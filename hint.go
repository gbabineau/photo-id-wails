package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
)

const (
	hintModel = "llama3.2:3b"
	hintURL   = "http://127.0.0.1:11434/api/chat"
)

var hintClient = &http.Client{
	Timeout:       120 * time.Second,
	Transport:     &http.Transport{},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

var hintWikipediaClient = &http.Client{Timeout: 30 * time.Second}

type SpeciesHint struct {
	Text          string `json:"text"`
	GuessedSource string `json:"guessedSource"`
	CorrectSource string `json:"correctSource"`
}

func (a *App) GetSpeciesHint(correct, guessed Species) (*SpeciesHint, error) {
	dir, err := comparisonDirectory()
	if err != nil {
		return nil, err
	}
	return getOrGenerateSpeciesHint(dir, correct, guessed, func() (*SpeciesHint, error) {
		return getSpeciesHint(a.ctx, hintClient, hintURL, hintWikipediaClient, wikipediaAPIURL, correct, guessed)
	})
}

func getOrGenerateSpeciesHint(dir string, correct, guessed Species, generate func() (*SpeciesHint, error)) (*SpeciesHint, error) {
	hint, err := loadAIComparison(dir, correct, guessed)
	if err != nil {
		return nil, err
	}
	if hint != nil {
		return hint, nil
	}
	hint, err = generate()
	if err != nil {
		return nil, err
	}
	if err := saveAIComparison(dir, correct, guessed, hint); err != nil {
		return nil, err
	}
	return hint, nil
}

type hintReference struct {
	extract string
	pageID  int
}

func getHintReference(ctx context.Context, client *http.Client, endpoint string, species Species) (hintReference, error) {
	params := url.Values{
		"action": {"query"}, "prop": {"extracts|pageprops"}, "explaintext": {"1"},
		"redirects": {"1"}, "titles": {species.CommonName}, "format": {"json"}, "formatversion": {"2"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return hintReference{}, fmt.Errorf("prepare Wikipedia reference request")
	}
	req.Header.Set("User-Agent", destinationUserAgent)
	resp, err := client.Do(req)
	if err != nil {
		return hintReference{}, fmt.Errorf("Wikipedia reference is unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return hintReference{}, fmt.Errorf("Wikipedia reference returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		Query struct {
			Pages []struct {
				PageID    int                        `json:"pageid"`
				Extract   string                     `json:"extract"`
				PageProps map[string]json.RawMessage `json:"pageprops"`
			} `json:"pages"`
		} `json:"query"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&result); err != nil || len(result.Query.Pages) != 1 {
		return hintReference{}, fmt.Errorf("invalid Wikipedia reference")
	}
	page := result.Query.Pages[0]
	if _, ambiguous := page.PageProps["disambiguation"]; ambiguous || page.PageID <= 0 || strings.TrimSpace(page.Extract) == "" {
		return hintReference{}, fmt.Errorf("Wikipedia reference for a species is missing or ambiguous")
	}
	if species.ScientificName != "" && !strings.Contains(strings.ToLower(page.Extract), strings.ToLower(species.ScientificName)) {
		return hintReference{}, fmt.Errorf("Wikipedia reference could not be matched to the species")
	}
	lead, _, _ := strings.Cut(page.Extract, "\n==")
	extract := lead
	for _, heading := range []string{"\n== Description ==", "\n== Identification =="} {
		if _, section, found := strings.Cut(page.Extract, heading); found {
			section, _, _ = strings.Cut(section, "\n==")
			extract += "\n" + section
			break
		}
	}
	if runes := []rune(extract); len(runes) > 5000 {
		extract = string(runes[:5000])
	}
	return hintReference{extract: extract, pageID: page.PageID}, nil
}

func getSpeciesHint(ctx context.Context, client *http.Client, endpoint string, wikiClient *http.Client, wikiEndpoint string, correct, guessed Species) (*SpeciesHint, error) {
	if strings.TrimSpace(correct.CommonName) == "" || strings.TrimSpace(guessed.CommonName) == "" ||
		strings.EqualFold(strings.TrimSpace(correct.CommonName), strings.TrimSpace(guessed.CommonName)) {
		return nil, fmt.Errorf("a hint requires two different species")
	}

	guessedReference, err := getHintReference(ctx, wikiClient, wikiEndpoint, guessed)
	if err != nil {
		return nil, err
	}
	correctReference, err := getHintReference(ctx, wikiClient, wikiEndpoint, correct)
	if err != nil {
		return nil, err
	}
	prompt := fmt.Sprintf(
		"Select a short exact phrase from the CHOSEN text describing an appearance trait that differs from the CORRECT bird. Quote the CHOSEN text exactly, without changing any words. The phrase must not contain ANY bird names or compare to another named bird. Do not write an explanation. If unsure, set quote to UNKNOWN.\nCHOSEN: %s\nCORRECT: %s",
		guessedReference.extract, correctReference.extract,
	)
	body, err := json.Marshal(struct {
		Model    string `json:"model"`
		Messages []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"messages"`
		Stream bool `json:"stream"`
		Format struct {
			Type       string                       `json:"type"`
			Properties map[string]map[string]string `json:"properties"`
			Required   []string                     `json:"required"`
		} `json:"format"`
		Options struct {
			Temperature float64 `json:"temperature"`
			NumPredict  int     `json:"num_predict"`
		} `json:"options"`
	}{
		Model: hintModel,
		Messages: []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		}{{Role: "user", Content: prompt}},
		Format: struct {
			Type       string                       `json:"type"`
			Properties map[string]map[string]string `json:"properties"`
			Required   []string                     `json:"required"`
		}{Type: "object", Properties: map[string]map[string]string{"quote": {"type": "string"}}, Required: []string{"quote"}},
		Options: struct {
			Temperature float64 `json:"temperature"`
			NumPredict  int     `json:"num_predict"`
		}{Temperature: 0, NumPredict: 80},
	})
	if err != nil {
		return nil, fmt.Errorf("prepare hint request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("prepare hint request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Ollama is unavailable or timed out; start Ollama and install %s", hintModel)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("Ollama model not found; run ollama pull %s", hintModel)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Ollama returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
		Done       bool   `json:"done"`
		DoneReason string `json:"done_reason"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&result); err != nil {
		return nil, fmt.Errorf("invalid response from Ollama")
	}
	var output struct {
		Quote string `json:"quote"`
	}
	if err := json.Unmarshal([]byte(result.Message.Content), &output); err != nil {
		return nil, fmt.Errorf("invalid hint from Ollama")
	}
	hint := strings.TrimSpace(output.Quote)
	normalize := func(text string) string { return strings.ToLower(strings.Join(strings.Fields(text), " ")) }
	if !result.Done || result.DoneReason == "length" || len([]rune(hint)) < 8 || len([]rune(hint)) > 500 ||
		len(strings.Fields(hint)) < 2 || strings.ContainsAny(hint, "\r\n<>[]") ||
		strings.Contains(strings.ToLower(hint), "http") || strings.Contains(strings.ToLower(hint), "unknown") ||
		hintRevealsSpecies(hint, correct, guessed) || !strings.Contains(normalize(guessedReference.extract), normalize(hint)) {
		return nil, fmt.Errorf("could not generate a safe, sourced hint; try again")
	}
	return &SpeciesHint{
		Text:          hint,
		GuessedSource: fmt.Sprintf("https://en.wikipedia.org/?curid=%d", guessedReference.pageID),
		CorrectSource: fmt.Sprintf("https://en.wikipedia.org/?curid=%d", correctReference.pageID),
	}, nil
}

var hintWordPattern = regexp.MustCompile(`[\pL\pN]+`)

func containsCorrectSpeciesName(text string, correct Species) bool {
	words := func(value string) string {
		return " " + strings.Join(hintWordPattern.FindAllString(strings.ToLower(value), -1), " ") + " "
	}
	for _, name := range []string{correct.CommonName, correct.ScientificName} {
		if strings.TrimSpace(name) != "" && strings.Contains(words(text), words(name)) {
			return true
		}
	}
	return false
}

func hintRevealsSpecies(hint string, correct, guessed Species) bool {
	words := func(text string) []string {
		return hintWordPattern.FindAllString(strings.ToLower(text), -1)
	}
	guessWords := make(map[string]bool)
	for _, word := range words(guessed.CommonName + " " + guessed.ScientificName) {
		guessWords[word] = true
	}
	hintWords := make(map[string]bool)
	for _, word := range words(hint) {
		hintWords[word] = true
	}
	for _, word := range words(correct.CommonName + " " + correct.ScientificName) {
		if len([]rune(word)) >= 3 && !guessWords[word] && hintWords[word] {
			return true
		}
	}
	// A full name must also be rejected when all of its words occur in the guess.
	if containsCorrectSpeciesName(hint, correct) {
		return true
	}
	for _, r := range hint {
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}
