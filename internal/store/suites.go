package store

import (
	"context"
	"sort"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/idgen"
	"flexycases/internal/model"
)

// ListSuites returns suite cards with case and plan usage counts.
func (s *Store) ListSuites(ctx context.Context) ([]model.SuiteSummary, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) ([]model.SuiteSummary, error) {
		result, err := tx.Run(ctx, `
			MATCH (s:TestSuite)
			OPTIONAL MATCH (s)-[rc:CONTAINS_CASE]->(:TestCase)
			WITH s, count(rc) AS caseCount
			OPTIONAL MATCH (p:TestPlan)-[rp:CONTAINS_SUITE]->(s)
			RETURN s, caseCount, count(DISTINCT p) AS planCount
			ORDER BY s.updatedAt DESC`, nil)
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]model.SuiteSummary, 0, len(records))
		for _, record := range records {
			node, err := nodeColumn(record, "s")
			if err != nil {
				return nil, err
			}
			cases, _ := record.Get("caseCount")
			plans, _ := record.Get("planCount")
			out = append(out, suiteSummaryFromNode(node, int64ToInt(cases), int64ToInt(plans)))
		}
		return out, nil
	})
}

// GetSuite returns a suite with its ordered test cases and variables.
func (s *Store) GetSuite(ctx context.Context, id string) (*model.Suite, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Suite, error) {
		result, err := tx.Run(ctx, "MATCH (s:TestSuite {id: $id}) RETURN s", map[string]any{"id": id})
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
		node, err := nodeColumn(records[0], "s")
		if err != nil {
			return nil, err
		}
		vars, err := variablesFromNode(node)
		if err != nil {
			return nil, err
		}
		out := &model.Suite{
			ID:          stringProp(node.Props, "id"),
			Title:       stringProp(node.Props, "title"),
			Description: stringProp(node.Props, "description"),
			Variables:   vars,
			Cases:       []model.CaseSummary{},
			CreatedAt:   stringProp(node.Props, "createdAt"),
			UpdatedAt:   stringProp(node.Props, "updatedAt"),
		}

		caseResult, err := tx.Run(ctx, `
			MATCH (s:TestSuite {id: $id})-[r:CONTAINS_CASE]->(c:TestCase)
			RETURN c.id AS id, r.position AS position
			ORDER BY r.position`, map[string]any{"id": id})
		if err != nil {
			return nil, err
		}
		caseRecords, err := caseResult.Collect(ctx)
		if err != nil {
			return nil, err
		}
		type positionedCase struct {
			id       string
			position int
		}
		refs := make([]positionedCase, 0, len(caseRecords))
		ids := make([]string, 0, len(caseRecords))
		for _, record := range caseRecords {
			caseID, _ := record.Get("id")
			position, _ := record.Get("position")
			refs = append(refs, positionedCase{id: toString(caseID), position: validPosition(position)})
			ids = append(ids, toString(caseID))
		}
		summaries, err := caseSummariesForIDs(ctx, tx, ids)
		if err != nil {
			return nil, err
		}
		byID := make(map[string]model.CaseSummary, len(summaries))
		for _, summary := range summaries {
			byID[summary.ID] = summary
		}
		sort.SliceStable(refs, func(i, j int) bool { return refs[i].position < refs[j].position })
		for _, ref := range refs {
			if summary, ok := byID[ref.id]; ok {
				out.Cases = append(out.Cases, summary)
			}
		}
		out.CaseCount = len(out.Cases)
		return out, nil
	})
}

// CreateSuite creates a suite and its ordered case list.
func (s *Store) CreateSuite(ctx context.Context, title, description string, vars map[string]string, caseIDs []string) (*model.Suite, error) {
	id, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (string, error) {
		refs, err := loadReferenceData(ctx, tx)
		if err != nil {
			return "", err
		}
		if err := validateCaseIDs(caseIDs, refs.caseIDs); err != nil {
			return "", err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return "", err
		}
		now := now()
		suiteID := idgen.New()
		result, err := tx.Run(ctx, `
			CREATE (s:TestSuite {
				id: $id, title: $title, description: $description, variables: $variables,
				createdAt: $now, updatedAt: $now
			})
			RETURN s`, map[string]any{
			"id": suiteID, "title": title, "description": description, "variables": encoded, "now": now,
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
		if err := replaceSuiteCases(ctx, tx, suiteID, caseIDs); err != nil {
			return "", err
		}
		return suiteID, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetSuite(ctx, id)
}

// UpdateSuite replaces editable fields and the ordered case list. The same
// case may intentionally appear more than once for data-driven execution.
func (s *Store) UpdateSuite(ctx context.Context, id, title, description string, vars map[string]string, caseIDs []string) (*model.Suite, error) {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, "MATCH (s:TestSuite {id: $id}) RETURN s", map[string]any{"id": id})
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
		if err := validateCaseIDs(caseIDs, refs.caseIDs); err != nil {
			return struct{}{}, err
		}
		encoded, err := encodeVariables(vars)
		if err != nil {
			return struct{}{}, err
		}
		if _, err := tx.Run(ctx, `
			MATCH (s:TestSuite {id: $id})
			SET s.title = $title, s.description = $description, s.variables = $variables, s.updatedAt = $now`,
			map[string]any{
				"id": id, "title": title, "description": description, "variables": encoded, "now": now(),
			}); err != nil {
			return struct{}{}, err
		}
		if err := replaceSuiteCases(ctx, tx, id, caseIDs); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetSuite(ctx, id)
}

// DeleteSuite removes an unreferenced suite.
func (s *Store) DeleteSuite(ctx context.Context, id string) error {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, `
			MATCH (s:TestSuite {id: $id})
			OPTIONAL MATCH (p:TestPlan)-[:CONTAINS_SUITE]->(s)
			RETURN collect(DISTINCT p { .id, .title }) AS plans`, map[string]any{"id": id})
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
		value, _ := records[0].Get("plans")
		usages := usageLabels(value, "тест-план")
		if len(usages) > 0 {
			return struct{}{}, &InUseError{Entity: "Тест-сьют", Usages: usages}
		}
		if _, err := tx.Run(ctx, "MATCH (s:TestSuite {id: $id}) DETACH DELETE s", map[string]any{"id": id}); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	return err
}

func validateCaseIDs(caseIDs []string, existing map[string]struct{}) error {
	seen := make(map[string]struct{}, len(caseIDs))
	for _, id := range caseIDs {
		if id == "" {
			return &InvalidError{Message: "Не указан тест-кейс"}
		}
		if _, ok := existing[id]; !ok {
			return &InvalidError{Message: "Тест-кейс не найден: " + id}
		}
		seen[id] = struct{}{}
	}
	return nil
}

func replaceSuiteCases(ctx context.Context, tx neo4j.ManagedTransaction, suiteID string, caseIDs []string) error {
	if _, err := tx.Run(ctx, `
		MATCH (s:TestSuite {id: $id})-[r:CONTAINS_CASE]->()
		DELETE r`, map[string]any{"id": suiteID}); err != nil {
		return err
	}
	items := make([]map[string]any, 0, len(caseIDs))
	for position, id := range caseIDs {
		items = append(items, map[string]any{"refId": id, "position": position})
	}
	_, err := tx.Run(ctx, `
		MATCH (s:TestSuite {id: $id})
		UNWIND $items AS item
		MATCH (c:TestCase {id: item.refId})
		CREATE (s)-[:CONTAINS_CASE {position: item.position}]->(c)`,
		map[string]any{"id": suiteID, "items": items})
	return err
}
