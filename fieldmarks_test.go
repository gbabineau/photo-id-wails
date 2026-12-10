package main

import (
	"os"
	"strings"
	"testing"
)

func TestFieldMarksPersistPerSpecies(t *testing.T) {
	dir := t.TempDir()
	swan := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor", SpeciesCode: "mutswa"}
	other := Species{CommonName: "Whooper Swan", SpeciesCode: "whoswa"}
	if err := saveFieldMarks(dir, swan, "  Orange bill and black knob.  "); err != nil {
		t.Fatal(err)
	}
	otherQuiz := Species{CommonName: "Mute Swan", SpeciesCode: "MUTSWA"}
	if got, err := loadFieldMarks(dir, otherQuiz); err != nil || got != "Orange bill and black knob." {
		t.Fatalf("field marks = %q, error = %v", got, err)
	}
	if got, err := loadFieldMarks(dir, other); err != nil || got != "" {
		t.Fatalf("other species field marks = %q, error = %v", got, err)
	}
	if err := saveFieldMarks(dir, swan, "Long neck."); err != nil {
		t.Fatal(err)
	}
	if got, err := loadFieldMarks(dir, swan); err != nil || got != "Long neck." {
		t.Fatalf("edited field marks = %q, error = %v", got, err)
	}
	if err := saveFieldMarks(dir, swan, ""); err != nil {
		t.Fatal(err)
	}
	if got, err := loadFieldMarks(dir, swan); err != nil || got != "" {
		t.Fatalf("cleared field marks = %q, error = %v", got, err)
	}
}

func TestFieldMarksRejectNamesAndReportStorageErrors(t *testing.T) {
	dir := t.TempDir()
	swan := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor"}
	for _, text := range []string{"MUTE SWAN has an orange bill.", "Cygnus olor has a knob.", strings.Repeat("x", 2001)} {
		if err := saveFieldMarks(dir, swan, text); err == nil {
			t.Errorf("expected invalid field marks to fail: %q", text)
		}
	}
	if _, err := loadFieldMarks(dir, Species{}); err == nil {
		t.Fatal("expected missing species to fail")
	}
	path, err := fieldMarksPath(dir, swan)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadFieldMarks(dir, swan); err == nil {
		t.Fatal("expected corrupt field marks to be reported")
	}
}
