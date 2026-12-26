package store

import (
	"context"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/model"
)

// referenceData is the set of IDs and test case linkage needed to validate a
// case rewrite. It is loaded inside the same write transaction as the update.
type referenceData struct {
	stepIDs   map[string]struct{}
	caseIDs   map[string]struct{}
	suiteIDs  map[string]struct{}
	adjacency map[string][]string
}

// loadReferenceData loads all step and case IDs plus the current nested-case
// edges. Test case graphs are small; one full scan per case save makes cycle
// checking exact even for deeply nested cases.
func loadReferenceData(ctx context.Context, tx neo4j.ManagedTransaction) (referenceData, error) {
	refs := referenceData{
		stepIDs:   map[string]struct{}{},
		caseIDs:   map[string]struct{}{},
		suiteIDs:  map[string]struct{}{},
		adjacency: map[string][]string{},
	}
	result, err := tx.Run(ctx, `
		CALL {
			MATCH (s:Step)
			RETURN collect(s.id) AS stepIDs
		}
		CALL {
			MATCH (c:TestCase)
			RETURN collect(c.id) AS caseIDs
		}
		CALL {
			MATCH (s:TestSuite)
			RETURN collect(s.id) AS suiteIDs
		}
		RETURN stepIDs, caseIDs, suiteIDs`, nil)
	if err != nil {
		return refs, err
	}
	records, err := result.Collect(ctx)
	if err != nil {
		return refs, err
	}
	if len(records) == 0 {
		return refs, nil
	}
	stepValue, _ := records[0].Get("stepIDs")
	caseValue, _ := records[0].Get("caseIDs")
	suiteValue, _ := records[0].Get("suiteIDs")
	for _, id := range refIDs(stepValue) {
		refs.stepIDs[id] = struct{}{}
	}
	for _, id := range refIDs(caseValue) {
		refs.caseIDs[id] = struct{}{}
	}
	for _, id := range refIDs(suiteValue) {
		refs.suiteIDs[id] = struct{}{}
	}

	linkResult, err := tx.Run(ctx, `
		MATCH (parent:TestCase)-[:INCLUDES_CASE]->(child:TestCase)
		RETURN parent.id AS parent, child.id AS child`, nil)
	if err != nil {
		return refs, err
	}
	linkRecords, err := linkResult.Collect(ctx)
	if err != nil {
		return refs, err
	}
	for _, record := range linkRecords {
		parent, _ := record.Get("parent")
		child, _ := record.Get("child")
		refs.adjacency[toString(parent)] = append(refs.adjacency[toString(parent)], toString(child))
	}
	return refs, nil
}

// validateCaseItems verifies references and rejects cycles before a case write.
func validateCaseItems(caseID string, items []model.CaseItem, refs referenceData) error {
	nested := make([]string, 0, len(items))
	for _, item := range items {
		switch item.Type {
		case model.ItemStep:
			if item.RefID == "" {
				return &InvalidError{Message: "Не указан шаг"}
			}
			if _, ok := refs.stepIDs[item.RefID]; !ok {
				return &InvalidError{Message: "Шаг не найден: " + item.RefID}
			}
		case model.ItemCase:
			if item.RefID == "" {
				return &InvalidError{Message: "Не указан вложенный тест-кейс"}
			}
			if _, ok := refs.caseIDs[item.RefID]; !ok {
				return &InvalidError{Message: "Тест-кейс не найден: " + item.RefID}
			}
			nested = append(nested, item.RefID)
		default:
			return &InvalidError{Message: "Неизвестный тип элемента тест-кейса: " + item.Type}
		}
	}
	if createsCycle(refs.adjacency, caseID, nested) {
		return &InvalidError{Message: "Вложенность тест-кейсов образует цикл: кейс не может содержать себя прямо или косвенно"}
	}
	return nil
}

// createsCycle reports whether adding caseID -> every nested case creates a
// cycle. A cycle exists when caseID is reachable from any nested case in the
// current INCLUDES_CASE graph.
func createsCycle(adjacency map[string][]string, caseID string, nested []string) bool {
	for _, start := range nested {
		if start == caseID {
			return true
		}
		stack := []string{start}
		visited := map[string]struct{}{start: {}}
		for len(stack) > 0 {
			last := len(stack) - 1
			node := stack[last]
			stack = stack[:last]
			for _, next := range adjacency[node] {
				if next == caseID {
					return true
				}
				if _, seen := visited[next]; seen {
					continue
				}
				visited[next] = struct{}{}
				stack = append(stack, next)
			}
		}
	}
	return false
}
