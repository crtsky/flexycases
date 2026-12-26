package store

import (
	"context"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/model"
)

// Stats returns library counters for the dashboard.
func (s *Store) Stats(ctx context.Context) (model.Stats, error) {
	return executeRead(ctx, s, func(tx neo4j.ManagedTransaction) (model.Stats, error) {
		result, err := tx.Run(ctx, `
			CALL { MATCH (s:Step) RETURN count(s) AS steps }
			CALL { MATCH (c:TestCase) RETURN count(c) AS cases }
			CALL { MATCH (su:TestSuite) RETURN count(su) AS suites }
			CALL { MATCH (p:TestPlan) RETURN count(p) AS plans }
			RETURN steps, cases, suites, plans`, nil)
		if err != nil {
			return model.Stats{}, err
		}
		records, err := result.Collect(ctx)
		if err != nil {
			return model.Stats{}, err
		}
		if len(records) == 0 {
			return model.Stats{}, nil
		}
		steps, _ := records[0].Get("steps")
		cases, _ := records[0].Get("cases")
		suites, _ := records[0].Get("suites")
		plans, _ := records[0].Get("plans")
		return model.Stats{
			Steps:  int64ToInt(steps),
			Cases:  int64ToInt(cases),
			Suites: int64ToInt(suites),
			Plans:  int64ToInt(plans),
		}, nil
	})
}
