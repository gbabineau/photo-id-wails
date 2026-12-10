# Photo ID

This is the Go/Wails workspace for a standalone desktop rewrite of the Python/Tkinter Photo ID quiz. The app opens quiz JSON, resolves common names against the eBird taxonomy, and runs a photo-identification quiz. Data-processing helpers have not yet been migrated.

## Prerequisites

- Go
- Node.js 24 and npm
- The Wails v2 CLI matching the Go module: `go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2`
- The platform-specific Wails build requirements: [https://wails.io/docs/gettingstarted/installation]

## Development

Run `wails dev` from the project root. Wails starts the Vite development server and provides live reload.

Choose **Open quiz** in the desktop app to load a quiz JSON file. Taxonomy is downloaded using `EBIRDAPIKEY` and cached in the user's cache directory. To use an existing taxonomy JSON file instead, set `EBIRD_TAXONOMY_PATH`. The parser fixture is `testdata/test_data.json`.

At startup, the app reads CSV life lists from the user's `photo-id/have_lists` cache directory. Species found there are marked with a blue dot in quiz details and beside the photo prompt.

Click a quiz photo to open the species' eBird page, also linked from quiz details.

### Optional identification hints

AI comparisons and personal field marks have separate **AI hints** and **Field marks** switches in the quiz. AI hints are off by default; the previous AI setting is reset to off once, and later choices are remembered. Field marks describe the bird in the photo, independent of the other dropdown choices, and appear before an answer is selected. Add or edit them whenever field marks are on. Avoid writing the bird's name or other clues that would reveal its identity.

For AI hints after incorrect answers, install [Ollama](https://ollama.com/download), start it, and run `ollama pull llama3.2:3b` (about 2 GB). The app sends the two species names to Wikipedia to fetch reference descriptions, and sends those descriptions to the local Ollama server at `127.0.0.1:11434`. It does not send the photo. AI hints quote Wikipedia, with source links shown alongside them. The model may take time to load and may select an inaccurate or non-distinguishing field mark. The app filters known correct species names, but cannot guarantee that a hint will never indirectly reveal the answer. The source link for the bird in the photo reveals the answer if opened. An in-progress request may finish after AI hints are turned off.

Successful AI hints are saved independently of the quiz in the user's configuration directory (`%APPDATA%\photo-id\comparisons` on Windows), with a separate entry for each correct/guessed species pair and direction. Field marks are stored per species in `%APPDATA%\photo-id\field-marks` on Windows and reused across quizzes. To clear them, edit and save an empty field. If field marks have unsaved changes when you end a quiz or close the window, you can save them, discard them, or return to the quiz. Field marks cannot include the bird's common or scientific name, although indirect spoilers are still possible. Older personal comparison files remain in the comparisons directory but are not displayed or automatically converted, since they may describe the other bird.

## Icon Assets

`build/grackle-avatar.jpg` is the original GitHub Pages avatar. The same image is bundled in the app header from `frontend/src/assets/images/grackle-avatar.jpg`. `build/appicon.png` is the square Wails icon source; Wails uses it to generate the Windows icon when `build/windows/icon.ico` is missing.

Photo lookup uses Playwright for Go to load eBird's media catalog in Chromium and complete the Anubis browser challenge. Catalog results and downloaded photo bytes are cached for eight months under the operating system's user cache directory (`photo-id/media` and `photo-id/photos`). Cached catalog results skip Chromium; cached photo bytes are reused when images are displayed. The first uncached search downloads the Playwright driver and Chromium headless shell, so it needs an internet connection. No Python interpreter is needed. eBird may change its catalog markup, which could require updating the result extraction logic.

## Build

Run `./build.ps1` in PowerShell to build the desktop application and run the Go unit tests. In VS Code, select **Terminal > Run Build Task** or press `Ctrl+Shift+B`, then choose **Build and test Photo ID**. The executable is written to `build/bin/photo-id.exe` on Windows. Build each release on its target platform with that platform's Wails prerequisites installed.

## GitHub Actions

The `Quality checks` workflow runs on pushes to every branch and pull requests targeting `main`. It builds the frontend, checks Go formatting, runs `go vet` and unit tests with coverage, and runs the gated eBird live test as an integration-test stub (it is skipped unless `PHOTO_ID_LIVE_MEDIA_TEST=1`).

SonarQube Cloud analysis is configured in `sonar-project.properties`. Create or bind this repository as a project in SonarQube Cloud, then add its token as the GitHub Actions secret `SONAR_TOKEN` to enable scans. The scan waits for the quality gate. Until the secret is configured, the SonarQube job succeeds with a notice that the scan was skipped. For a self-hosted SonarQube Server, set the `SONAR_HOST_URL` repository variable and update `sonar-project.properties` for that server.

For a local `act` experiment, put a token you already have in the ignored root file `sonar.local.env` as `SONAR_TOKEN=...`, then pass it with `act --secret-file sonar.local.env`. Do not paste the token into chat or commit that file. `act` needs Docker and cannot faithfully reproduce this workflow's `windows-latest` job; use GitHub Actions for the end-to-end test. GitHub does not reveal a secret's saved value, so generate a new SonarQube token if you no longer have it.

To block merges when checks fail, add a branch protection rule or ruleset for `main` in GitHub and require the `Build and test` and `SonarQube` checks. Configure the Sonar token before making the SonarQube check a required status.

## Packaging

There is a powershell file to package the app in `.\package.ps1`

To use it, install NSIS (`winget install NSIS.NSIS`) and make sure `makensis` is on the PATH.

Then

```powershell
run wails build -clean -nsis
```

This produces `build/bin/photo-id-amd64-installer.exe`. It installs the app, adds Start Menu and desktop shortcuts, and registers an uninstaller. It also installs the WebView2 runtime if the machine lacks it, which is rare on current Windows.

