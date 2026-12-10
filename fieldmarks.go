package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func fieldMarksDirectory() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("locate field marks storage: %w", err)
	}
	return filepath.Join(dir, "photo-id", "field-marks"), nil
}

func fieldMarksPath(dir string, species Species) (string, error) {
	if strings.TrimSpace(species.CommonName) == "" {
		return "", fmt.Errorf("field marks require a species")
	}
	hash := sha256.Sum256([]byte(speciesIdentity(species)))
	return filepath.Join(dir, hex.EncodeToString(hash[:])+".json"), nil
}

func loadFieldMarks(dir string, species Species) (string, error) {
	path, err := fieldMarksPath(dir, species)
	if err != nil {
		return "", err
	}
	var text string
	if err := readComparisonFile(path, &text); err != nil {
		return "", fmt.Errorf("load field marks: %w", err)
	}
	if containsCorrectSpeciesName(text, species) {
		return "", fmt.Errorf("saved field marks name the bird in the photo")
	}
	return text, nil
}

func saveFieldMarks(dir string, species Species, text string) error {
	path, err := fieldMarksPath(dir, species)
	if err != nil {
		return err
	}
	text = strings.TrimSpace(text)
	if len([]rune(text)) > 2000 {
		return fmt.Errorf("field marks must be 2000 characters or fewer")
	}
	if containsCorrectSpeciesName(text, species) {
		return fmt.Errorf("field marks must not name the bird in the photo")
	}
	if err := writeComparisonFile(path, text); err != nil {
		return fmt.Errorf("save field marks: %w", err)
	}
	return nil
}

func (a *App) GetFieldMarks(species Species) (string, error) {
	dir, err := fieldMarksDirectory()
	if err != nil {
		return "", err
	}
	return loadFieldMarks(dir, species)
}

func (a *App) SaveFieldMarks(species Species, text string) error {
	dir, err := fieldMarksDirectory()
	if err != nil {
		return err
	}
	return saveFieldMarks(dir, species, text)
}
