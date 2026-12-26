package store

import (
	"context"
	"sort"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/idgen"
	"flexycases/internal/model"
)

// ListCases returns test case cards with step and nested-case counts.
func (s *Store) ListCases(ctx context.Context) ([]model.CaseSummary, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) ([]model.CaseSummary, error) {
		result, err := tx.Run(ctx, `
			MATCH (c:TestCase)
			OPTIONAL MATCH (c)-[rs:CONTAINS]->(:Step)
			WITH c, count(rs) AS stepCount
			OPTIONAL MATCH (c)-[rc:INCLUDES_CASE]->(:TestCase)
			RETURN c, stepCount, count(rc) AS nestedCount
			ORDER BY c.updatedAt DESC`, nil)
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]model.CaseSummary, 0, len(records))
		for _, record := range records {
			node, err := nodeColumn(record, "c")
			if err != nil {
				return nil, err
			}
			steps, _ := record.Get("stepCount")
			nested, _ := record.Get("nestedCount")
			out = append(out, caseSummaryFromNode(node, int64ToInt(steps), int64ToInt(nested)))
		}
		return out, nil
	})
}

// GetCase returns a test case with its ordered, enriched items.
func (s *Store) GetCase(ctx context.Context, id string) (*model.Case, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Case, error) {
		result, err := tx.Run(ctx, "MATCH (c:TestCase {id: $id}) RETURN c", map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		if len(records) == 0 {
			return nil, ErrNotFound
		}
		node, err := nodeColumn(records[0], "c")
		if err != nil {
			return nil, err
		}
		vars, err := variablesFromNode(node)
		if err != nil {
			return nil, err
		}
		out := &model.Case{
			ID:             stringProp(node.Props, "id"),
			Title:          stringProp(node.Props, "title"),
			Description:    stringProp(node.Props, "description"),
			Variables:      vars,
			DedupeRepeated: boolProp(node.Props, "dedupeRepeated"),
			Items:          []model.CaseItem{},
			CreatedAt:      stringProp(node.Props, "createdAt"),
			UpdatedAt:      stringProp(node.Props, "updatedAt"),
		}

		type positionedStep struct {
			position int
			item     model.CaseItem
		}
		type positionedCase struct {
			position int
			refID    string
		}
		stepResult, err := tx.Run(ctx, `
			MATCH (c:TestCase {id: $id})-[r:CONTAINS]->(s:Step)
			RETURN s, r.position AS position`, map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		stepRecords, err := stepResult.Collect(ctx)
		if err != nil {
			return nil, err
		}
		stepItems := make([]positionedStep, 0, len(stepRecords))
		for _, record := range stepRecords {
			stepNode, err := nodeColumn(record, "s")
			if err != nil {
				return nil, err
			}
			position, _ := record.Get("position")
			stepItems = append(stepItems, positionedStep{
				position: validPosition(position),
				item: model.CaseItem{
					Type:  model.ItemStep,
					RefID: stringProp(stepNode.Props, "id"),
					Step: &model.StepSummary{
						ID:          stringProp(stepNode.Props, "id"),
						Title:       stringProp(stepNode.Props, "title"),
						Description: stringProp(stepNode.Props, "description"),
						Body:        stringProp(stepNode.Props, "body"),
						Expected:    stringProp(stepNode.Props, "expected"),
					},
				},
			})
		}

		caseResult, err := tx.Run(ctx, `
			MATCH (c:TestCase {id: $id})-[r:INCLUDES_CASE]->(n:TestCase)
			RETURN n.id AS id, r.position AS position`, map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		caseRecords, err := caseResult.Collect(ctx)
		if err != nil {
			return nil, err
		}
		caseRefs := make([]positionedCase, 0, len(caseRecords))
		caseIDs := make([]string, 0, len(caseRecords))
		for _, record := range caseRecords {
			refID, _ := record.Get("id")
			position, _ := record.Get("position")
			caseRefs = append(caseRefs, positionedCase{position: validPosition(position), refID: toString(refID)})
			caseIDs = append(caseIDs, toString(refID))
		}
		summaries, err := caseSummariesForIDs(ctx, tx, caseIDs)
		if err != nil {
			return nil, err
		}
		summaryByID := make(map[string]model.CaseSummary, len(summaries))
		for _, summary := range summaries {
			summaryByID[summary.ID] = summary
		}

		type positionedItem struct {
			position int
			item     model.CaseItem
		}
		positioned := make([]positionedItem, 0, len(stepItems)+len(caseRefs))
		for _, step := range stepItems {
			positioned = append(positioned, positionedItem{position: step.position, item: step.item})
		}
		for _, ref := range caseRefs {
			summary, ok := summaryByID[ref.refID]
			if !ok {
				continue
			}
			positioned = append(positioned, positionedItem{
				position: ref.position,
				item: model.CaseItem{
					Type:  model.ItemCase,
					RefID: ref.refID,
					Case:  &summary,
				},
			})
		}
		sort.SliceStable(positioned, func(i, j int) bool { return positioned[i].position < positioned[j].position })
		out.Items = make([]model.CaseItem, 0, len(positioned))
		for _, entry := range positioned {
			out.Items = append(out.Items, entry.item)
		}
		for _, item := range out.Items {
			if item.Type == model.ItemStep {
				out.StepCount++
			} else {
				out.NestedCount++
			}
		}
		out.ItemCount = out.StepCount + out.NestedCount
		return out, nil
	})
}

// CreateCase creates a test case and its ordered items. Nested cases may not
// create a cycle and all references must exist.
func (s *Store) CreateCase(ctx context.Context, title, description string, vars map[string]string, dedupeRepeated bool, items []model.CaseItem) (*model.Case, error) {
	id, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (string, error) {
		refs, err := loadReferenceData(ctx, tx)
		if err != nil {
			return "", err
		}
		caseID := idgen.New()
		if err := validateCaseItems(caseID, items, refs); err != nil {
			return "", err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return "", err
		}
		now := now()
		result, err := tx.Run(ctx, `
			CREATE (c:TestCase {
				id: $id, title: $title, description: $description, variables: $variables,
				dedupeRepeated: $dedupeRepeated, createdAt: $now, updatedAt: $now
			})
			RETURN c`, map[string]any{
			"id": caseID, "title": title, "description": description, "variables": encoded,
			"dedupeRepeated": dedupeRepeated, "now": now,
		})
		if err != nil {
			return "", err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return "", err
		}
		if record == nil {
			return "", ErrNotFound
		}
		if err := replaceCaseItems(ctx, tx, caseID, items); err != nil {
			return "", err
		}
		return caseID, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetCase(ctx, id)
}

// UpdateCase replaces the editable case fields and its ordered item list.
func (s *Store) UpdateCase(ctx context.Context, id, title, description string, vars map[string]string, dedupeRepeated bool, items []model.CaseItem) (*model.Case, error) {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, "MATCH (c:TestCase {id: $id}) RETURN c", map[string]any{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return struct{}{}, err
		}
		if record == nil {
			return struct{}{}, ErrNotFound
		}
		refs, err := loadReferenceData(ctx, tx)
		if err != nil {
			return struct{}{}, err
		}
		if err := validateCaseItems(id, items, refs); err != nil {
			return struct{}{}, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			MATCH (c:TestCase {id: $id})
			SET c.title = $title, c.description = $description, c.variables = $variables,
			    c.dedupeRepeated = $dedupeRepeated, c.updatedAt = $now`,
			map[string]any{
				"id": id, "title": title, "description": description, "variables": encoded,
				"dedupeRepeated": dedupeRepeated, "now": now(),
			}); err != nil {
			return struct{}{}, err
		}
		if err := replaceCaseItems(ctx, tx, id, items); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetCase(ctx, id)
}

// DeleteCase deletes an unreferenced test case. Cases referenced by another
// case, a suite or a plan cannot be deleted.
func (s *Store) DeleteCase(ctx context.Context, id string) error {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, `
			MATCH (c:TestCase {id: $id})
			OPTIONAL MATCH (parent:TestCase)-[:INCLUDES_CASE]->(c)
			OPTIONAL MATCH (suite:TestSuite)-[:CONTAINS_CASE]->(c)
			OPTIONAL MATCH (plan:TestPlan)-[:CONTAINS_CASE]->(c)
			RETURN collect(DISTINCT parent { .id, .title }) AS parents,
			       collect(DISTINCT suite { .id, .title }) AS suites,
			       collect(DISTINCT plan { .id, .title }) AS plans`, map[string]any{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return struct{}{}, err
		}
		if len(records) == 0 {
			return struct{}{}, ErrNotFound
		}
		var usages []string
		if value, _ := records[0].Get("parents"); value != nil {
			usages = append(usages, usageLabels(value, "тест-кейс")...)
		}
		if value, _ := records[0].Get("suites"); value != nil {
			usages = append(usages, usageLabels(value, "тест-сьют")...)
		}
		if value, _ := records[0].Get("plans"); value != nil {
			usages = append(usages, usageLabels(value, "тест-план")...)
		}
		if len(usages) > 0 {
			return struct{}{}, &InUseError{Entity: "Тест-кейс", Usages: usages}
		}
		if _, err := tx.Run(ctx, "MATCH (c:TestCase {id: $id}) DETACH DELETE c", map[string]any{"id": id}); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	return err
}

// replaceCaseItems deletes and recreates all outgoing item relationships of a
// case in the current transaction.
func replaceCaseItems(ctx context.Context, tx neo4j.ManagedTransaction, caseID string, items []model.CaseItem) error {
	if _, err := tx.Run(ctx, `
		MATCH (c:TestCase {id: $id})-[r:CONTAINS|INCLUDES_CASE]->()
		DELETE r`, map[string]any{"id": caseID}); err != nil {
		return err
	}
	stepItems := make([]map[string]any, 0, len(items))
	caseItems := make([]map[string]any, 0, len(items))
	for position, item := range items {
		switch item.Type {
		case model.ItemStep:
			stepItems = append(stepItems, map[string]any{"refId": item.RefID, "position": position})
		case model.ItemCase:
			caseItems = append(caseItems, map[string]any{"refId": item.RefID, "position": position})
		}
	}
	if _, err := tx.Run(ctx, `
		MATCH (c:TestCase {id: $id})
		UNWIND $items AS item
		MATCH (s:Step {id: item.refId})
		CREATE (c)-[:CONTAINS {position: item.position}]->(s)`,
		map[string]any{"id": caseID, "items": stepItems}); err != nil {
		return err
	}
	if _, err := tx.Run(ctx, `
		MATCH (c:TestCase {id: $id})
		UNWIND $items AS item
		MATCH (n:TestCase {id: item.refId})
		CREATE (c)-[:INCLUDES_CASE {position: item.position}]->(n)`,
		map[string]any{"id": caseID, "items": caseItems}); err != nil {
		return err
	}
	return nil
}

func toString(value any) string {
	s, _ := value.(string)
	return s
}
