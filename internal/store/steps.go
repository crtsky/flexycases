package store

import (
	"context"
	"errors"
	"fmt"
	"sort"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/idgen"
	"flexycases/internal/model"
)

// ListSteps returns every reusable step with its usage count, most recently
// updated first.
func (s *Store) ListSteps(ctx context.Context) ([]model.Step, error) {
	steps, err := executeRead(ctx, s, func(tx neo4j.ManagedTransaction) ([]model.Step, error) {
		result, err := tx.Run(ctx, `
			MATCH (s:Step)
			OPTIONAL MATCH (c:TestCase)-[r:CONTAINS]->(s)
			WITH s, count(DISTINCT c) AS usageCount
			RETURN s, usageCount
			ORDER BY s.updatedAt DESC`, nil)
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		steps := make([]model.Step, 0, len(records))
		for _, record := range records {
			node, err := nodeColumn(record, "s")
			if err != nil {
				return nil, err
			}
			count, _ := record.Get("usageCount")
			steps = append(steps, *stepFromNode(node, int64ToInt(count)))
		}
		return steps, nil
	})
	if err != nil {
		return nil, err
	}
	return steps, nil
}

// GetStep returns a step and all cases that reference it. It returns
// ErrNotFound if the step does not exist.
func (s *Store) GetStep(ctx context.Context, id string) (*model.Step, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Step, error) {
		result, err := tx.Run(ctx, `
			MATCH (s:Step {id: $id})
			OPTIONAL MATCH (c:TestCase)-[r:CONTAINS]->(s)
			WITH s, count(DISTINCT c) AS usageCount, collect(DISTINCT c.id) AS caseIDs
			RETURN s, usageCount, caseIDs`, map[string]any{"id": id})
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
		record := records[0]
		node, err := nodeColumn(record, "s")
		if err != nil {
			return nil, err
		}
		usage, _ := record.Get("usageCount")
		caseIDsRaw, _ := record.Get("caseIDs")
		caseIDs := refIDs(caseIDsRaw)
		usages, err := caseSummariesForIDs(ctx, tx, caseIDs)
		if err != nil {
			return nil, err
		}
		return stepFromNode(node, int64ToInt(usage), usages...), nil
	})
}

// CreateStep inserts a reusable step.
func (s *Store) CreateStep(ctx context.Context, title, description, body, expected string) (*model.Step, error) {
	step, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Step, error) {
		now := now()
		node, err := createNode(ctx, tx, `
			CREATE (s:Step {
				id: $id, title: $title, description: $description, body: $body, expected: $expected,
				createdAt: $now, updatedAt: $now
			})
			RETURN s`, map[string]any{
			"id": idgen.New(), "title": title, "description": description, "body": body, "expected": expected, "now": now,
		}, "s")
		if err != nil {
			return nil, err
		}
		return stepFromNode(node, 0), nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetStep(ctx, step.ID)
}

// UpdateStep replaces the editable fields of a reusable step. All cases that
// reference the step see the change immediately.
func (s *Store) UpdateStep(ctx context.Context, id, title, description, body, expected string) (*model.Step, error) {
	step, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (*model.Step, error) {
		now := now()
		result, err := tx.Run(ctx, `
			MATCH (s:Step {id: $id})
			SET s.title = $title, s.description = $description, s.body = $body, s.expected = $expected, s.updatedAt = $now
			RETURN s`, map[string]any{
			"id": id, "title": title, "description": description, "body": body, "expected": expected, "now": now,
		})
		if err != nil {
			return nil, err
		}
		record, err := singleRecord(ctx, result)
		if err != nil {
			return nil, err
		}
		if record == nil {
			return nil, ErrNotFound
		}
		node, err := nodeColumn(record, "s")
		if err != nil {
			return nil, err
		}
		return stepFromNode(node, 0), nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetStep(ctx, step.ID)
}

// DeleteStep removes an unused step. A step that is still part of a test case
// cannot be deleted; callers receive names of the referencing cases.
func (s *Store) DeleteStep(ctx context.Context, id string) error {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		result, err := tx.Run(ctx, `
			MATCH (s:Step {id: $id})
			OPTIONAL MATCH (c:TestCase)-[:CONTAINS]->(s)
			RETURN s, collect(DISTINCT c { .id, .title }) AS cases`, map[string]any{"id": id})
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
		raw, _ := records[0].Get("cases")
		usages := usageLabels(raw, "тест-кейс")
		if len(usages) > 0 {
			return struct{}{}, &InUseError{Entity: "Шаг", Usages: usages}
		}
		if _, err := tx.Run(ctx, "MATCH (s:Step {id: $id}) DETACH DELETE s", map[string]any{"id": id}); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	return err
}

func stepFromNode(node neo4j.Node, usageCount int, usages ...model.CaseSummary) *model.Step {
	return &model.Step{
		StepSummary: model.StepSummary{
			ID:          stringProp(node.Props, "id"),
			Title:       stringProp(node.Props, "title"),
			Description: stringProp(node.Props, "description"),
			Body:        stringProp(node.Props, "body"),
			Expected:    stringProp(node.Props, "expected"),
		},
		UsageCount: usageCount,
		Usages:     usages,
		CreatedAt:  stringProp(node.Props, "createdAt"),
		UpdatedAt:  stringProp(node.Props, "updatedAt"),
	}
}

// caseSummariesForIDs fetches lightweight case cards for already known IDs.
// Input order is preserved.
func caseSummariesForIDs(ctx context.Context, tx neo4j.ManagedTransaction, ids []string) ([]model.CaseSummary, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	result, err := tx.Run(ctx, `
		MATCH (c:TestCase)
		WHERE c.id IN $ids
		OPTIONAL MATCH (c)-[rs:CONTAINS]->(:Step)
		WITH c, count(rs) AS stepCount
		OPTIONAL MATCH (c)-[rc:INCLUDES_CASE]->(:TestCase)
		RETURN c, stepCount, count(rc) AS nestedCount`, map[string]any{"ids": ids})
	if err != nil {
		return nil, err
	}
	records, err := result.Collect(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]model.CaseSummary, len(records))
	for _, record := range records {
		node, err := nodeColumn(record, "c")
		if err != nil {
			return nil, err
		}
		steps, _ := record.Get("stepCount")
		nested, _ := record.Get("nestedCount")
		summary := caseSummaryFromNode(node, int64ToInt(steps), int64ToInt(nested))
		byID[summary.ID] = summary
	}
	out := make([]model.CaseSummary, 0, len(ids))
	for _, id := range ids {
		if summary, ok := byID[id]; ok {
			out = append(out, summary)
		} else {
			// Dangling references are prevented by delete guards. Keep the
			// listing deterministic if old data contains one.
			out = append(out, model.CaseSummary{ID: id, Title: "Удалённый тест-кейс"})
		}
	}
	return out, nil
}

func nodeColumn(record *neo4j.Record, key string) (neo4j.Node, error) {
	value, ok := record.Get(key)
	if !ok {
		return neo4j.Node{}, fmt.Errorf("record has no column %q", key)
	}
	node, ok := value.(neo4j.Node)
	if !ok {
		return neo4j.Node{}, fmt.Errorf("column %q is not a node (%T)", key, value)
	}
	return node, nil
}

func singleRecord(ctx context.Context, result neo4j.ResultWithContext) (*neo4j.Record, error) {
	records, err := result.Collect(ctx)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		return nil, nil
	}
	return records[0], nil
}

func createNode(ctx context.Context, tx neo4j.ManagedTransaction, query string, params map[string]any, column string) (neo4j.Node, error) {
	result, err := tx.Run(ctx, query, params)
	if err != nil {
		return neo4j.Node{}, err
	}
	record, err := singleRecord(ctx, result)
	if err != nil {
		return neo4j.Node{}, err
	}
	if record == nil {
		return neo4j.Node{}, errors.New("query returned no node")
	}
	return nodeColumn(record, column)
}

func int64ToInt(value any) int {
	switch v := value.(type) {
	case int64:
		return int(v)
	case int:
		return v
	default:
		return 0
	}
}

// usageLabels turns collected {id,title} maps into human labels for 409
// responses. It sorts labels so the message is deterministic.
func usageLabels(value any, kind string) []string {
	raw, ok := value.([]any)
	if !ok {
		return nil
	}
	labels := make([]string, 0, len(raw))
	for _, entry := range raw {
		props, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		title, _ := props["title"].(string)
		if title == "" {
			title = fmt.Sprint(props["id"])
		}
		labels = append(labels, kind+" «"+title+"»")
	}
	sort.Strings(labels)
	return labels
}
