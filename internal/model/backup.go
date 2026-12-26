package model

// BackupFormat and BackupVersion identify the portable JSON backup shape.
const (
	BackupFormat  = "flexycases-backup"
	BackupVersion = 1
)

// Backup is a complete, portable snapshot of the flexycases graph. Derived
// counters and summaries are intentionally omitted: they are rebuilt from the
// relationships on restore.
type Backup struct {
	Format     string           `json:"format"`
	Version    int              `json:"version"`
	ExportedAt string           `json:"exportedAt"`
	Steps      []BackupStep     `json:"steps"`
	Cases      []BackupCase     `json:"cases"`
	Suites     []BackupSuite    `json:"suites"`
	Plans      []BackupPlan     `json:"plans"`
	ValueSets  []BackupValueSet `json:"valueSets"`
}

type BackupStep struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Body        string `json:"body"`
	Expected    string `json:"expected"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

type BackupCaseItem struct {
	Type  string `json:"type"`
	RefID string `json:"refId"`
}

type BackupCase struct {
	ID             string            `json:"id"`
	Title          string            `json:"title"`
	Description    string            `json:"description"`
	Variables      map[string]string `json:"variables"`
	DedupeRepeated bool              `json:"dedupeRepeated"`
	Items          []BackupCaseItem  `json:"items"`
	CreatedAt      string            `json:"createdAt"`
	UpdatedAt      string            `json:"updatedAt"`
}

type BackupSuite struct {
	ID          string            `json:"id"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	CaseIDs     []string          `json:"caseIds"`
	CreatedAt   string            `json:"createdAt"`
	UpdatedAt   string            `json:"updatedAt"`
}

type BackupPlanEntry struct {
	Type  string `json:"type"`
	RefID string `json:"refId"`
}

type BackupPlan struct {
	ID          string            `json:"id"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Variables   map[string]string `json:"variables"`
	Entries     []BackupPlanEntry `json:"entries"`
	CreatedAt   string            `json:"createdAt"`
	UpdatedAt   string            `json:"updatedAt"`
}

type BackupValueSet struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Values      []string `json:"values"`
	CreatedAt   string   `json:"createdAt"`
	UpdatedAt   string   `json:"updatedAt"`
}
