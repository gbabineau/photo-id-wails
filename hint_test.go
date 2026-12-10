package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestSpeciesHintRequestAndResponse(t *testing.T) {
	wiki := mockHintWikipedia(t)
	defer wiki.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/api/chat" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		var request struct {
			Model    string `json:"model"`
			Stream   bool   `json:"stream"`
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Errorf("decode hint request: %v", err)
			return
		}
		if request.Model != hintModel || request.Stream || len(request.Messages) != 1 ||
			!strings.Contains(request.Messages[0].Content, "Whooper Swan") ||
			!strings.Contains(request.Messages[0].Content, "Mute Swan") ||
			strings.Contains(request.Messages[0].Content, "private note") {
			t.Errorf("unexpected hint request: %+v", request)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"message":{"content":"{\"quote\":\"yellow and black bill\"}"},"done":true}`))
	}))
	defer server.Close()

	correct := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor", Notes: "private note"}
	guessed := Species{CommonName: "Whooper Swan", ScientificName: "Cygnus cygnus"}
	hint, err := getSpeciesHint(context.Background(), server.Client(), server.URL+"/api/chat", wiki.Client(), wiki.URL, correct, guessed)
	if err != nil || hint == nil || hint.Text != "yellow and black bill" ||
		hint.GuessedSource != "https://en.wikipedia.org/?curid=12" || hint.CorrectSource != "https://en.wikipedia.org/?curid=34" {
		t.Fatalf("hint = %+v, err = %v", hint, err)
	}
}

func mockHintWikipedia(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Query().Get("titles") {
		case "Whooper Swan":
			_, _ = w.Write([]byte(`{"query":{"pages":[{"pageid":12,"extract":"Whooper Swan (Cygnus cygnus) has a yellow and black bill."}]}}`))
		case "Mute Swan":
			_, _ = w.Write([]byte(`{"query":{"pages":[{"pageid":34,"extract":"Mute Swan (Cygnus olor) has an orange bill."}]}}`))
		default:
			_, _ = w.Write([]byte(`{"query":{"pages":[{"missing":true}]}}`))
		}
	}))
}

func TestSpeciesHintRejectsSpoilersAndFailures(t *testing.T) {
	wiki := mockHintWikipedia(t)
	defer wiki.Close()
	correct := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor"}
	guessed := Species{CommonName: "Whooper Swan", ScientificName: "Cygnus cygnus"}
	for _, tt := range []struct {
		name   string
		status int
		body   string
	}{
		{"common name", 200, `{"message":{"content":"{\"quote\":\"Unlike the Mute Swan, it has a yellow bill\"}"},"done":true}`},
		{"partial name", 200, `{"message":{"content":"{\"quote\":\"the mute bird\"}"},"done":true}`},
		{"scientific name", 200, `{"message":{"content":"{\"quote\":\"Cygnus olor\"}"},"done":true}`},
		{"uncertain", 200, `{"message":{"content":"{\"quote\":\"UNKNOWN\"}"},"done":true}`},
		{"invented", 200, `{"message":{"content":"{\"quote\":\"A distinctive black throat patch\"}"},"done":true}`},
		{"unhelpfully short", 200, `{"message":{"content":"{\"quote\":\"bill\"}"},"done":true}`},
		{"unfinished", 200, `{"message":{"content":"{\"quote\":\"yellow and black bill\"}"},"done":false}`},
		{"truncated", 200, `{"message":{"content":"{\"quote\":\"yellow and black bill\"}"},"done":true,"done_reason":"length"}`},
		{"invalid output", 200, `{"message":{"content":"not JSON"},"done":true}`},
		{"model missing", 404, `{"error":"model not found"}`},
		{"invalid response", 200, `{`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer server.Close()
			hint, err := getSpeciesHint(context.Background(), server.Client(), server.URL, wiki.Client(), wiki.URL, correct, guessed)
			if err == nil || hint != nil {
				t.Fatalf("expected no hint and an error, got %+v, %v", hint, err)
			}
		})
	}
}

func TestSpeciesHintRejectsSameSpecies(t *testing.T) {
	species := Species{CommonName: "Mute Swan"}
	if _, err := getSpeciesHint(context.Background(), http.DefaultClient, hintURL, http.DefaultClient, wikipediaAPIURL, species, species); err == nil {
		t.Fatal("expected an error for identical species")
	}
}

func TestSpeciesHintRejectsMissingReference(t *testing.T) {
	wiki := mockHintWikipedia(t)
	defer wiki.Close()
	correct := Species{CommonName: "Mute Swan"}
	guessed := Species{CommonName: "Unknown bird"}
	if _, err := getSpeciesHint(context.Background(), http.DefaultClient, hintURL, wiki.Client(), wiki.URL, correct, guessed); err == nil {
		t.Fatal("expected an error for a missing reference")
	}
}

func TestLiveOllamaHint(t *testing.T) {
	if os.Getenv("PHOTO_ID_LIVE_OLLAMA_TEST") != "1" {
		t.Skip("set PHOTO_ID_LIVE_OLLAMA_TEST=1 to test the local Ollama model")
	}
	correct := Species{CommonName: "Mute Swan", ScientificName: "Cygnus olor"}
	guessed := Species{CommonName: "Whooper Swan", ScientificName: "Cygnus cygnus"}
	if _, err := getSpeciesHint(t.Context(), hintClient, hintURL, hintWikipediaClient, wikipediaAPIURL, correct, guessed); err != nil {
		t.Fatalf("local hint request: %v", err)
	}
}
