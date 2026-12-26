package store

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/idgen"
	"flexycases/internal/model"
)

// ListValueSets returns named value lists, optionally filtered by a fuzzy-free
// substring query over title, description and id.
func (s *Store) ListValueSets(ctx context.Context, query string) ([]model.ValueSet, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) ([]model.ValueSet, error) {
		result, err := tx.Run(ctx, `
			MATCH (v:ValueSet)
			WHERE $q = '' OR toLower(v.title) CONTAINS $q
			   OR toLower(coalesce(v.description, '')) CONTAINS $q
			   OR v.id CONTAINS $q
			RETURN v
			ORDER BY v.updatedAt DESC`, map[string]any{"q": strings.ToLower(strings.TrimSpace(query))})
		if err != nil {
			return nil, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]model.ValueSet, 0, len(records))
		for _, record := range records {
			node, err := nodeColumn(record, "v")
			if err != nil {
				return nil, err
			}
			set, err := valueSetFromNode(node)
			if err != nil {
				return nil, err
			}
			out = append(out, *set)
		}
		return out, nil
	})
}

// GetValueSet returns one named value list.
func (s *Store) GetValueSet(ctx context.Context, id string) (*model.ValueSet, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (*model.ValueSet, error) {
		result, err := tx.Run(ctx, "MATCH (v:ValueSet {id: $id}) RETURN v", map[string]any{"id": id})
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
		node, err := nodeColumn(records[0], "v")
		if err != nil {
			return nil, err
		}
		return valueSetFromNode(node)
	})
}

// CreateValueSet stores a new named value list.
func (s *Store) CreateValueSet(ctx context.Context, title, description string, values []string) (*model.ValueSet, error) {
	encoded, err := encodeStringList(values)
	if err != nil {
		return nil, err
	}
	return executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (*model.ValueSet, error) {
		now := now()
		item := &model.ValueSet{
			ID:          idgen.New(),
			Title:       title,
			Description: description,
			Values:      append([]string(nil), values...),
			CreatedAt:   now,
			UpdatedAt:   now,
		}
		_, err := tx.Run(ctx, `
			CREATE (v:ValueSet {
				id: $id, title: $title, description: $description, values: $values,
				createdAt: $createdAt, updatedAt: $updatedAt
			})`, map[string]any{
			"id":          item.ID,
			"title":       item.Title,
			"description": item.Description,
			"values":      encoded,
			"createdAt":   item.CreatedAt,
			"updatedAt":   item.UpdatedAt,
		})
		if err != nil {
			return nil, err
		}
		return item, nil
	})
}

// UpdateValueSet replaces the editable content of a value list.
func (s *Store) UpdateValueSet(ctx context.Context, id, title, description string, values []string) (*model.ValueSet, error) {
	encoded, err := encodeStringList(values)
	if err != nil {
		return nil, err
	}
	return executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (*model.ValueSet, error) {
		result, err := tx.Run(ctx, `
			MATCH (v:ValueSet {id: $id})
			SET v.title = $title, v.description = $description, v.values = $values, v.updatedAt = $updatedAt
			RETURN v`, map[string]any{
			"id":          id,
			"title":       title,
			"description": description,
			"values":      encoded,
			"updatedAt":   now(),
		})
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
		node, err := nodeColumn(records[0], "v")
		if err != nil {
			return nil, err
		}
		return valueSetFromNode(node)
	})
}

// DeleteValueSet removes a set only when no case, suite or plan variable value
// still references it through the {{@set:<id>}} token.
func (s *Store) DeleteValueSet(ctx context.Context, id string) error {
	_, err := executeWrite(ctx, s, func(tx neo4j.ManagedTransaction) (struct{}, error) {
		exists, err := tx.Run(ctx, "MATCH (v:ValueSet {id: $id}) RETURN v.id AS id", map[string]any{"id": id})
		if err != nil {
			return struct{}{}, err
		}
		records, err := exists.Collect(ctx)
		if err != nil {
			return struct{}{}, err
		}
		if len(records) == 0 {
			return struct{}{}, ErrNotFound
		}
		token := "{{@set:" + id + "}}"
		usageResult, err := tx.Run(ctx, `
			MATCH (n)
			WHERE (n:TestCase OR n:TestSuite OR n:TestPlan) AND n.variables CONTAINS $token
			RETURN head(labels(n)) AS kind, n.id AS id, n.title AS title`, map[string]any{"token": token})
		if err != nil {
			return struct{}{}, err
		}
		usageRecords, err := usageResult.Collect(ctx)
		if err != nil {
			return struct{}{}, err
		}
		usages := make([]string, 0, len(usageRecords))
		for _, record := range usageRecords {
			kind, _ := record.Get("kind")
			title, _ := record.Get("title")
			label := strings.ToLower(toString(kind))
			switch label {
			case "testcase":
				label = "тест-кейс"
			case "testsuite":
				label = "тест-сьют"
			case "testplan":
				label = "тест-план"
			default:
				label = "объект"
			}
			usages = append(usages, fmt.Sprintf("%s «%s»", label, toString(title)))
		}
		if len(usages) > 0 {
			return struct{}{}, &InUseError{Entity: "Набор значений", Usages: usages}
		}
		if _, err := tx.Run(ctx, "MATCH (v:ValueSet {id: $id}) DETACH DELETE v", map[string]any{"id": id}); err != nil {
			return struct{}{}, err
		}
		return struct{}{}, nil
	})
	return err
}

func valueSetFromNode(node neo4j.Node) (*model.ValueSet, error) {
	values, err := decodeStringList(stringProp(node.Props, "values"))
	if err != nil {
		return nil, fmt.Errorf("decode value set %s: %w", stringProp(node.Props, "id"), err)
	}
	return &model.ValueSet{
		ID:          stringProp(node.Props, "id"),
		Title:       stringProp(node.Props, "title"),
		Description: stringProp(node.Props, "description"),
		Values:      values,
		CreatedAt:   stringProp(node.Props, "createdAt"),
		UpdatedAt:   stringProp(node.Props, "updatedAt"),
	}, nil
}

func encodeStringList(values []string) (string, error) {
	if values == nil {
		values = []string{}
	}
	raw, err := json.Marshal(values)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func decodeStringList(raw string) ([]string, error) {
	if raw == "" {
		return []string{}, nil
	}
	var values []string
	if err := json.Unmarshal([]byte(raw), &values); err != nil {
		return nil, err
	}
	if values == nil {
		values = []string{}
	}
	return values, nil
}
