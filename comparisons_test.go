package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestComparisonsPersistAcrossQuizzesAndAreDirectional(t *testing.T) {
	dir := t.TempDir()
	correct := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor", SpeciesCode: "mutswa"}
	guessed := Species{CommonName: "Whooper Swan", SpeciesCode: "whoswa"}
	hint := &SpeciesHint{Text: "yellow and black bill", GuessedSource: "https://en.wikipedia.org/?curid=12", CorrectSource: "https://en.wikipedia.org/?curid=34"}
	calls := 0
	generate := func() (*SpeciesHint, error) {
		calls++
		return hint, nil
	}
	if _, err := getOrGenerateSpeciesHint(dir, correct, guessed, generate); err != nil {
		t.Fatal(err)
	}
	if err := saveHumanComparison(dir, correct, guessed, "The selected bird has a yellow bill."); err != nil {
		t.Fatal(err)
	}
	otherQuizCorrect := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor", SpeciesCode: "MUTSWA"}
	otherQuizGuess := Species{CommonName: "Whooper Swan", SpeciesCode: "WHOSWA"}
	got, err := loadComparison(dir, otherQuizCorrect, otherQuizGuess)
	if err != nil || got.Human != "The selected bird has a yellow bill." || got.AI == nil || *got.AI != *hint {
		t.Fatalf("reloaded comparison = %+v, error = %v", got, err)
	}
	if _, err := getOrGenerateSpeciesHint(dir, otherQuizCorrect, otherQuizGuess, generate); err != nil || calls != 1 {
		t.Fatalf("cached hint made %d generation calls, error = %v", calls, err)
	}
	reversed, err := loadComparison(dir, guessed, correct)
	if err != nil || reversed.Human != "" || reversed.AI != nil {
		t.Fatalf("reverse comparison = %+v, error = %v", reversed, err)
	}
	if err := saveHumanComparison(dir, correct, guessed, ""); err != nil {
		t.Fatal(err)
	}
	got, err = loadComparison(dir, correct, guessed)
	if err != nil || got.Human != "" || got.AI == nil {
		t.Fatalf("cleared human comparison = %+v, error = %v", got, err)
	}
}

func TestHumanComparisonRejectsCorrectSpeciesName(t *testing.T) {
	dir := t.TempDir()
	correct := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor"}
	guessed := Species{CommonName: "Whooper Swan"}
	for _, text := range []string{"Unlike the MUTE SWAN, it has a yellow bill.", "Cygnus olor has an orange bill.", strings.Repeat("x", 2001)} {
		if err := saveHumanComparison(dir, correct, guessed, text); err == nil {
			t.Errorf("expected invalid comparison to fail: %q", text)
		}
	}
	if err := saveHumanComparison(dir, correct, guessed, "The chosen swan has a yellow bill.\nIts call is louder."); err != nil {
		t.Fatal(err)
	}
}

func TestComparisonStorageErrorsAreReported(t *testing.T) {
	dir := t.TempDir()
	correct := Species{CommonName: "Mute Swan", SpeciesCode: "mutswa"}
	guessed := Species{CommonName: "Whooper Swan", SpeciesCode: "whoswa"}
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, key+".human.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadComparison(dir, correct, guessed); err == nil {
		t.Fatal("expected corrupt comparison to be reported")
	}
	if err := os.Remove(filepath.Join(dir, key+".human.json")); err != nil {
		t.Fatal(err)
	}
	want := errors.New("generation failed")
	if _, err := getOrGenerateSpeciesHint(dir, correct, guessed, func() (*SpeciesHint, error) { return nil, want }); !errors.Is(err, want) {
		t.Fatalf("generation error = %v", err)
	}
}

func TestLoadHumanComparisonsForDropdown(t *testing.T) {
	dir := t.TempDir()
	correct := Species{CommonName: "Mute Swan", SpeciesCode: "mutswa"}
	whooper := Species{CommonName: "Whooper Swan", SpeciesCode: "whoswa"}
	trumpeter := Species{CommonName: "Trumpeter Swan", SpeciesCode: "truswa"}
	other := Species{CommonName: "Tundra Swan", SpeciesCode: "tunswa"}
	if err := saveHumanComparison(dir, correct, whooper, "Yellow bill."); err != nil {
		t.Fatal(err)
	}
	if err := saveHumanComparison(dir, correct, trumpeter, "Black bill."); err != nil {
		t.Fatal(err)
	}
	if err := saveHumanComparison(dir, whooper, correct, "Reverse direction."); err != nil {
		t.Fatal(err)
	}
	key, err := comparisonKey(correct, whooper)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, key+".ai.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := loadHumanComparisons(dir, correct, []Species{trumpeter, other, whooper})
	if err != nil || len(got) != 3 || got[0] != "Black bill." || got[1] != "" || got[2] != "Yellow bill." {
		t.Fatalf("dropdown comparisons = %#v, error = %v", got, err)
	}
	if err := os.WriteFile(filepath.Join(dir, key+".human.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadHumanComparisons(dir, correct, []Species{whooper}); err == nil {
		t.Fatal("expected corrupt personal comparison to be reported")
	}
}

func TestAIHintIndependentOfHumanComparison(t *testing.T) {
	dir := t.TempDir()
	correct := Species{CommonName: "Mute Swan", SpeciesCode: "mutswa"}
	guessed := Species{CommonName: "Whooper Swan", SpeciesCode: "whoswa"}
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, key+".human.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	want := &SpeciesHint{Text: "yellow and black bill"}
	got, err := getOrGenerateSpeciesHint(dir, correct, guessed, func() (*SpeciesHint, error) { return want, nil })
	if err != nil || got != want {
		t.Fatalf("AI hint = %#v, error = %v", got, err)
	}
}
