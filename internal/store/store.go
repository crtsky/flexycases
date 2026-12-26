// Package store is the Neo4j persistence layer of flexycases.
//
// The graph uses five node labels and five relationship types:
//
//	(Step)
//	(TestCase)-[:CONTAINS {position}]->(Step)
//	(TestCase)-[:INCLUDES_CASE {position}]->(TestCase)
//	(TestSuite)-[:CONTAINS_CASE {position}]->(TestCase)
//	(TestPlan)-[:CONTAINS_SUITE {position}]->(TestSuite)
//	(TestPlan)-[:CONTAINS_CASE {position}]->(TestCase)
//	(ValueSet) — standalone named values used by scope variables
//
// Ordered includes are stored as relationships with a zero-based position.
// Everything that mutates an ordered collection does so in one transaction.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/model"
)

// ErrNotFound is returned when an entity does not exist.
var ErrNotFound = errors.New("not found")

// InUseError prevents deleting a node that other entities still reference.
type InUseError struct {
	Entity string
	Usages []string
}

// Error implements the error interface.
func (e *InUseError) Error() string {
	if len(e.Usages) == 0 {
		return e.Entity + " используется"
	}
	return e.Entity + " используется: " + joinUsages(e.Usages)
}

func joinUsages(usages []string) string {
	const max = 5
	out := ""
	for i, u := range usages {
		if i == max {
			out += fmt.Sprintf(" и ещё %d", len(usages)-max)
			break
		}
		if i > 0 {
			out += ", "
		}
		out += u
	}
	return out
}

// InvalidError is a referential or structural validation error discovered by
// the store, for example an attempt to create a cycle of nested cases.
type InvalidError struct {
	Message string
}

// Error implements the error interface.
func (e *InvalidError) Error() string { return e.Message }

// Store owns the Neo4j driver and exposes CRUD operations over the graph.
type Store struct {
	driver   neo4j.DriverWithContext
	database string
}

// New creates a Store using an already configured driver.
func New(driver neo4j.DriverWithContext, database string) *Store {
	if database == "" {
		database = "neo4j"
	}
	return &Store{driver: driver, database: database}
}

// Init verifies connectivity and creates uniqueness constraints. It is
// idempotent so the app can safely retry it while Neo4j starts.
func (s *Store) Init(ctx context.Context) error {
	if err := s.driver.VerifyConnectivity(ctx); err != nil {
		return fmt.Errorf("verify neo4j connectivity: %w", err)
	}
	constraints := []string{
		"CREATE CONSTRAINT flexycases_step_id IF NOT EXISTS FOR (n:Step) REQUIRE n.id IS UNIQUE",
		"CREATE CONSTRAINT flexycases_case_id IF NOT EXISTS FOR (n:TestCase) REQUIRE n.id IS UNIQUE",
		"CREATE CONSTRAINT flexycases_suite_id IF NOT EXISTS FOR (n:TestSuite) REQUIRE n.id IS UNIQUE",
		"CREATE CONSTRAINT flexycases_plan_id IF NOT EXISTS FOR (n:TestPlan) REQUIRE n.id IS UNIQUE",
		"CREATE CONSTRAINT flexycases_valueset_id IF NOT EXISTS FOR (n:ValueSet) REQUIRE n.id IS UNIQUE",
	}
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{DatabaseName: s.database, AccessMode: neo4j.AccessModeWrite})
	defer session.Close(ctx)
	for _, query := range constraints {
		if _, err := session.Run(ctx, query, nil); err != nil {
			return fmt.Errorf("create constraint: %w", err)
		}
	}
	return nil
}

// Ping checks that the database answers a trivial query. The health endpoint
// uses it so Docker can tell a live process from a live database.
func (s *Store) Ping(ctx context.Context) error {
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{DatabaseName: s.database, AccessMode: neo4j.AccessModeRead})
	defer session.Close(ctx)
	records, err := session.Run(ctx, "RETURN 1 AS ok", nil)
	if err != nil {
		return err
	}
	collected, err := records.Collect(ctx)
	if err != nil {
		return err
	}
	if len(collected) != 1 {
		return errors.New("neo4j ping returned no rows")
	}
	return nil
}

// Close closes the driver and its connection pool.
func (s *Store) Close(ctx context.Context) error {
	return s.driver.Close(ctx)
}

// executeRead runs fn in a retryable read transaction.
func executeRead[T any](ctx context.Context, s *Store, fn func(neo4j.ManagedTransaction) (T, error)) (T, error) {
	var zero T
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{DatabaseName: s.database, AccessMode: neo4j.AccessModeRead})
	defer session.Close(ctx)
	value, err := session.ExecuteRead(ctx, func(tx neo4j.ManagedTransaction) (any, error) {
		return fn(tx)
	})
	if err != nil {
		return zero, err
	}
	typed, ok := value.(T)
	if !ok {
		return zero, fmt.Errorf("unexpected read result type %T", value)
	}
	return typed, nil
}

// executeWrite runs fn in a retryable write transaction.
func executeWrite[T any](ctx context.Context, s *Store, fn func(neo4j.ManagedTransaction) (T, error)) (T, error) {
	var zero T
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{DatabaseName: s.database, AccessMode: neo4j.AccessModeWrite})
	defer session.Close(ctx)
	value, err := session.ExecuteWrite(ctx, func(tx neo4j.ManagedTransaction) (any, error) {
		return fn(tx)
	})
	if err != nil {
		return zero, err
	}
	typed, ok := value.(T)
	if !ok {
		return zero, fmt.Errorf("unexpected write result type %T", value)
	}
	return typed, nil
}

func now() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func stringProp(props map[string]any, key string) string {
	value, _ := props[key].(string)
	return value
}

func boolProp(props map[string]any, key string) bool {
	value, _ := props[key].(bool)
	return value
}

func intProp(props map[string]any, key string) int {
	switch value := props[key].(type) {
	case int64:
		return int(value)
	case int:
		return value
	case float64:
		return int(value)
	default:
		return 0
	}
}

func variablesFromNode(node neo4j.Node) (map[string]string, error) {
	raw := stringProp(node.Props, "variables")
	if raw == "" {
		return map[string]string{}, nil
	}
	var vars map[string]string
	if err := json.Unmarshal([]byte(raw), &vars); err != nil {
		return nil, fmt.Errorf("decode variables of %s: %w", node.ElementId, err)
	}
	if vars == nil {
		vars = map[string]string{}
	}
	return vars, nil
}

func encodeVariables(vars map[string]string) (string, error) {
	if vars == nil {
		vars = map[string]string{}
	}
	raw, err := json.Marshal(vars)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func caseSummaryFromNode(node neo4j.Node, stepCount, nestedCount int) model.CaseSummary {
	return model.CaseSummary{
		ID:          stringProp(node.Props, "id"),
		Title:       stringProp(node.Props, "title"),
		Description: stringProp(node.Props, "description"),
		StepCount:   stepCount,
		NestedCount: nestedCount,
		ItemCount:   stepCount + nestedCount,
		UpdatedAt:   stringProp(node.Props, "updatedAt"),
	}
}

func suiteSummaryFromNode(node neo4j.Node, caseCount, planCount int) model.SuiteSummary {
	return model.SuiteSummary{
		ID:          stringProp(node.Props, "id"),
		Title:       stringProp(node.Props, "title"),
		Description: stringProp(node.Props, "description"),
		CaseCount:   caseCount,
		PlanCount:   planCount,
		UpdatedAt:   stringProp(node.Props, "updatedAt"),
	}
}

func planSummaryFromNode(node neo4j.Node, entryCount, caseCount int) model.PlanSummary {
	return model.PlanSummary{
		ID:          stringProp(node.Props, "id"),
		Title:       stringProp(node.Props, "title"),
		Description: stringProp(node.Props, "description"),
		EntryCount:  entryCount,
		CaseCount:   caseCount,
		UpdatedAt:   stringProp(node.Props, "updatedAt"),
	}
}

// validPosition converts Neo4j's int64 position to a sorted Go integer. A
// missing relationship property falls back to zero, which is still stable.
func validPosition(value any) int {
	switch v := value.(type) {
	case int64:
		return int(v)
	case int:
		return v
	default:
		return 0
	}
}

// refIDs extracts IDs from a record column that contains a list of strings.
func refIDs(value any) []string {
	raw, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if id, ok := item.(string); ok {
			out = append(out, id)
		}
	}
	return out
}
