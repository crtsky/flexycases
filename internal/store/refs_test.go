package store

import "testing"

func TestCreatesCycleSelf(t *testing.T) {
	if !createsCycle(nil, "b", []string{"b"}) {
		t.Fatal("self reference must be a cycle")
	}
}

func TestCreatesCycleIndirect(t *testing.T) {
	adjacency := map[string][]string{
		"c": {"b"},
	}
	if !createsCycle(adjacency, "b", []string{"c"}) {
		t.Fatal("b -> c -> b must be detected")
	}
}

func TestCreatesCycleRepeatedUseIsNotCycle(t *testing.T) {
	adjacency := map[string][]string{
		"c": {"d"},
	}
	if createsCycle(adjacency, "b", []string{"c"}) {
		t.Fatal("b -> c and c -> d is not a cycle")
	}
}

func TestCreatesCycleDeep(t *testing.T) {
	adjacency := map[string][]string{
		"x": {"y"},
		"y": {"z"},
		"z": {"b"},
	}
	if !createsCycle(adjacency, "b", []string{"x"}) {
		t.Fatal("deep path must be detected")
	}
}
