// Package validate centralizes limits and validation rules for API input.
// Handlers use it before touching the graph so bad requests get clear,
// field-specific messages.
package validate

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"flexycases/internal/variables"
)

const (
	MaxTitle          = 200
	MaxDescription    = 20000
	MaxBody           = 200000
	MaxExpected       = 20000
	MaxItems          = 500
	MaxVariables      = 200
	MaxVarValue       = 20000
	MaxValueSetValues = 100
)

// Error is a validation failure for a single API field.
type Error struct {
	Field   string
	Message string
}

// Error implements the error interface.
func (e *Error) Error() string {
	return e.Message
}

// Title trims a title and checks that it is present and within the limit.
func Title(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", &Error{Field: "title", Message: "Укажите название"}
	}
	if utf8.RuneCountInString(v) > MaxTitle {
		return "", &Error{Field: "title", Message: fmt.Sprintf("Название длиннее %d символов", MaxTitle)}
	}
	return v, nil
}

// Description trims surrounding whitespace and checks the description limit.
func Description(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if utf8.RuneCountInString(v) > MaxDescription {
		return "", &Error{Field: "description", Message: fmt.Sprintf("Описание длиннее %d символов", MaxDescription)}
	}
	return v, nil
}

// Body checks the action text of a step. It may be empty.
func Body(raw string) (string, error) {
	v := strings.TrimRight(raw, "\n")
	if utf8.RuneCountInString(v) > MaxBody {
		return "", &Error{Field: "body", Message: fmt.Sprintf("Текст действия длиннее %d символов", MaxBody)}
	}
	return v, nil
}

// Expected checks the expected behavior of a step. It may be empty.
func Expected(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if utf8.RuneCountInString(v) > MaxExpected {
		return "", &Error{Field: "expected", Message: fmt.Sprintf("Ожидаемое поведение длиннее %d символов", MaxExpected)}
	}
	return v, nil
}

// Variables validates names and values and returns a non-nil map.
func Variables(raw map[string]string) (map[string]string, error) {
	if len(raw) > MaxVariables {
		return nil, &Error{Field: "variables", Message: fmt.Sprintf("Слишком много переменных (максимум %d)", MaxVariables)}
	}
	out := make(map[string]string, len(raw))
	for name, value := range raw {
		if !variables.ValidName(name) {
			return nil, &Error{Field: "variables", Message: fmt.Sprintf("Недопустимое имя переменной «%s»", name)}
		}
		if utf8.RuneCountInString(value) > MaxVarValue {
			return nil, &Error{Field: "variables", Message: fmt.Sprintf("Значение переменной «%s» длиннее %d символов", name, MaxVarValue)}
		}
		out[name] = value
	}
	return out, nil
}

// ValueSetValues validates a named list of reusable variable values.
func ValueSetValues(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, &Error{Field: "values", Message: "Добавьте хотя бы одно значение"}
	}
	if len(raw) > MaxValueSetValues {
		return nil, &Error{Field: "values", Message: fmt.Sprintf("Слишком много значений (максимум %d)", MaxValueSetValues)}
	}
	out := make([]string, 0, len(raw))
	for _, value := range raw {
		if utf8.RuneCountInString(value) > MaxVarValue {
			return nil, &Error{Field: "values", Message: fmt.Sprintf("Значение длиннее %d символов", MaxVarValue)}
		}
		out = append(out, value)
	}
	return out, nil
}

// Items validates the number of test case items.
func Items(count int) error {
	if count > MaxItems {
		return &Error{Field: "items", Message: fmt.Sprintf("В тест-кейсе слишком много элементов (максимум %d)", MaxItems)}
	}
	return nil
}

// Entries validates the number of test plan entries.
func Entries(count int) error {
	if count > MaxItems {
		return &Error{Field: "entries", Message: fmt.Sprintf("В тест-плане слишком много элементов (максимум %d)", MaxItems)}
	}
	return nil
}
