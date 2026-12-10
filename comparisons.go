package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

type SpeciesComparison struct {
	Human string       `json:"human"`
	AI    *SpeciesHint `json:"ai,omitempty"`
}

func comparisonDirectory() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("locate comparison storage: %w", err)
	}
	return filepath.Join(dir, "photo-id", "comparisons"), nil
}

func speciesIdentity(species Species) string {
	if code := strings.TrimSpace(species.SpeciesCode); code != "" {
		return "code:" + strings.ToLower(code)
	}
	return "name:" + strings.ToLower(strings.Join(strings.Fields(species.CommonName), " "))
}

func comparisonKey(correct, guessed Species) (string, error) {
	if strings.TrimSpace(correct.CommonName) == "" || strings.TrimSpace(guessed.CommonName) == "" ||
		speciesIdentity(correct) == speciesIdentity(guessed) ||
		strings.EqualFold(strings.TrimSpace(correct.CommonName), strings.TrimSpace(guessed.CommonName)) {
		return "", fmt.Errorf("a comparison requires two different species")
	}
	key, err := json.Marshal([]string{speciesIdentity(correct), speciesIdentity(guessed)})
	if err != nil {
		return "", fmt.Errorf("prepare comparison key: %w", err)
	}
	hash := sha256.Sum256(key)
	return hex.EncodeToString(hash[:]), nil
}

func readComparisonFile(path string, value any) error {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read saved comparison: %w", err)
	}
	if err := json.Unmarshal(data, value); err != nil {
		return fmt.Errorf("parse saved comparison: %w", err)
	}
	return nil
}

func writeComparisonFile(path string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return fmt.Errorf("encode comparison: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create comparison directory: %w", err)
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".comparison-*.tmp")
	if err != nil {
		return fmt.Errorf("create temporary comparison: %w", err)
	}
	defer os.Remove(file.Name())
	if _, err := file.Write(data); err != nil {
		file.Close()
		return fmt.Errorf("write comparison: %w", err)
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return fmt.Errorf("sync comparison: %w", err)
	}
	if err := file.Close(); err != nil {
		return fmt.Errorf("close comparison: %w", err)
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return fmt.Errorf("save comparison: %w", err)
	}
	return nil
}

func loadComparison(dir string, correct, guessed Species) (*SpeciesComparison, error) {
	human, err := loadHumanComparison(dir, correct, guessed)
	if err != nil {
		return nil, err
	}
	ai, err := loadAIComparison(dir, correct, guessed)
	if err != nil {
		return nil, err
	}
	return &SpeciesComparison{Human: human, AI: ai}, nil
}

func loadHumanComparison(dir string, correct, guessed Species) (string, error) {
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		return "", err
	}
	var human string
	if err := readComparisonFile(filepath.Join(dir, key+".human.json"), &human); err != nil {
		return "", err
	}
	if containsCorrectSpeciesName(human, correct) {
		return "", fmt.Errorf("saved comparison names the correct bird; edit it before displaying")
	}
	return human, nil
}

func loadAIComparison(dir string, correct, guessed Species) (*SpeciesHint, error) {
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		return nil, err
	}
	var ai *SpeciesHint
	if err := readComparisonFile(filepath.Join(dir, key+".ai.json"), &ai); err != nil {
		return nil, err
	}
	if ai != nil && hintRevealsSpecies(ai.Text, correct, guessed) {
		return nil, fmt.Errorf("saved AI hint may reveal the correct bird")
	}
	return ai, nil
}

func loadHumanComparisons(dir string, correct Species, choices []Species) ([]string, error) {
	comparisons := make([]string, len(choices))
	for i, choice := range choices {
		text, err := loadHumanComparison(dir, correct, choice)
		if err != nil {
			return nil, fmt.Errorf("load comparison for %s: %w", choice.CommonName, err)
		}
		comparisons[i] = text
	}
	return comparisons, nil
}

func saveHumanComparison(dir string, correct, guessed Species, text string) error {
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		return err
	}
	text = strings.TrimSpace(text)
	if len([]rune(text)) > 2000 {
		return fmt.Errorf("comparison must be 2000 characters or fewer")
	}
	if containsCorrectSpeciesName(text, correct) {
		return fmt.Errorf("comparison must not name the correct bird")
	}
	return writeComparisonFile(filepath.Join(dir, key+".human.json"), text)
}

func saveAIComparison(dir string, correct, guessed Species, hint *SpeciesHint) error {
	key, err := comparisonKey(correct, guessed)
	if err != nil {
		return err
	}
	return writeComparisonFile(filepath.Join(dir, key+".ai.json"), hint)
}

func (a *App) GetSpeciesComparison(correct, guessed Species) (*SpeciesComparison, error) {
	dir, err := comparisonDirectory()
	if err != nil {
		return nil, err
	}
	return loadComparison(dir, correct, guessed)
}

func (a *App) GetHumanComparisons(correct Species, choices []Species) ([]string, error) {
	dir, err := comparisonDirectory()
	if err != nil {
		return nil, err
	}
	return loadHumanComparisons(dir, correct, choices)
}

func (a *App) SaveHumanComparison(correct, guessed Species, text string) error {
	dir, err := comparisonDirectory()
	if err != nil {
		return err
	}
	return saveHumanComparison(dir, correct, guessed, text)
}
