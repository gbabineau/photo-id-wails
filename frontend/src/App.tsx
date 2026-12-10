import { useEffect, useMemo, useRef, useState } from 'react';
import { EnableCloseConfirmation, GetDestinationImages, GetFieldMarks, GetPhotoDataURL, GetRegionName, GetSpeciesHint, LoadQuizPhotos, OpenQuiz, OpenRecentQuiz, QuitApp, SaveFieldMarks } from '../wailsjs/go/main/App';
import { main } from '../wailsjs/go/models';
import { BrowserOpenURL, EventsOn } from '../wailsjs/runtime/runtime';
import grackleAvatar from './assets/images/grackle-avatar.jpg';
import './App.css';

type Species = {
    comName: string;
    sciName?: string;
    speciesCode?: string;
    frequency?: number;
    notes?: string;
    Habitat?: string;
    seenBefore?: boolean;
};

type FieldMarksDraft = { species: Species; text: string };

type Quiz = {
    name: string;
    path: string;
    start_month: number;
    end_month: number;
    location: string;
    notes: string;
    species: Species[];
    taxonomyWarning?: string;
};

type RecentQuiz = {
    name: string;
    path: string;
    lastRun: number;
    location?: string;
};

type PhotoResult = {
    photos: Record<string, string[]>;
    warnings: string[] | null;
};

type PhotoProgress = {
    current: number;
    total: number;
    species: string;
    stage: string;
};

const months = [
    '', 'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
];

const recentQuizStorageKey = 'photo-id.recent-quizzes.v1';
const tripsStorageKey = 'photo-id.trips.v1';
const legacyTripStorageKey = 'photo-id.next-trip.v1';
const photoCardWidthStorageKey = 'photo-id.photo-card-width.v1';
const hintsEnabledStorageKey = 'photo-id.hints-enabled.v1';
const humanHintsEnabledStorageKey = 'photo-id.human-hints-enabled.v1';
const aiHintsEnabledStorageKey = 'photo-id.ai-hints-enabled.v2';
const defaultPhotoCardWidth = 400;

function speciesURL(speciesCode: string): string {
    return `https://ebird.org/species/${speciesCode}`;
}

function readPhotoCardWidth(): number {
    try {
        const width = Number(window.localStorage.getItem(photoCardWidthStorageKey));
        return Number.isFinite(width) && width >= 300 && width <= 640 ? width : defaultPhotoCardWidth;
    } catch {
        return defaultPhotoCardWidth;
    }
}

function readHintsEnabled(key: string): boolean {
    try {
        return (window.localStorage.getItem(key) ?? window.localStorage.getItem(hintsEnabledStorageKey)) !== 'false';
    } catch {
        return true;
    }
}

function readAIHintsEnabled(): boolean {
    try {
        return window.localStorage.getItem(aiHintsEnabledStorageKey) === 'true';
    } catch {
        return false;
    }
}

type Trip = { id: string; place: string; date: string };

function newTripId(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function isTripFields(item: unknown): item is { place: string; date: string } {
    if (typeof item !== 'object' || item === null) return false;
    const trip = item as Partial<Trip>;
    return typeof trip.place === 'string' && typeof trip.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(trip.date);
}

function readTrips(): Trip[] {
    try {
        const stored = window.localStorage.getItem(tripsStorageKey);
        if (stored !== null) {
            const parsed: unknown = JSON.parse(stored);
            if (!Array.isArray(parsed)) return [];
            return parsed.filter(isTripFields).map((trip) => ({ id: (trip as Partial<Trip>).id || newTripId(), place: trip.place, date: trip.date }));
        }
        const legacy: unknown = JSON.parse(window.localStorage.getItem(legacyTripStorageKey) || 'null');
        return isTripFields(legacy) ? [{ id: newTripId(), place: legacy.place, date: legacy.date }] : [];
    } catch {
        return [];
    }
}

function formatTripDate(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(year, month - 1, day));
}

function daysUntil(date: string): number {
    const [year, month, day] = date.split('-').map(Number);
    const today = new Date();
    const todayUTC = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((Date.UTC(year, month - 1, day) - todayUTC) / 86400000);
}
const maxRecentQuizzes = 10;

function readRecentQuizzes(): RecentQuiz[] {
    try {
        const stored: unknown = JSON.parse(window.localStorage.getItem(recentQuizStorageKey) || '[]');
        if (!Array.isArray(stored)) return [];
        return stored.filter((item): item is RecentQuiz => {
            if (typeof item !== 'object' || item === null) return false;
            const recent = item as Partial<RecentQuiz>;
            return typeof recent.name === 'string'
                && typeof recent.path === 'string'
                && typeof recent.lastRun === 'number'
                && Number.isFinite(recent.lastRun);
        }).slice(0, maxRecentQuizzes);
    } catch {
        return [];
    }
}

function formatRecentDate(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(timestamp);
}

function FieldMarks({ species, savedDraft, closeProtectionReady, onDraftChange, onSavingChange }: {
    species: Species;
    savedDraft?: FieldMarksDraft;
    closeProtectionReady: boolean;
    onDraftChange: (species: Species, text: string | null) => void;
    onSavingChange: (saving: boolean) => void;
}) {
    const [marks, setMarks] = useState('');
    const [draft, setDraft] = useState(savedDraft?.text ?? '');
    const [editing, setEditing] = useState(!!savedDraft);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [loadError, setLoadError] = useState('');
    const [loading, setLoading] = useState(true);
    const [reload, setReload] = useState(0);
    const active = useRef(false);

    useEffect(() => {
        let cancelled = false;
        active.current = true;
        setLoading(true);
        setLoadError('');
        GetFieldMarks(species)
            .then((saved) => {
                if (cancelled) return;
                setMarks(saved);
                setLoading(false);
            })
            .catch((error_: unknown) => {
                if (cancelled) return;
                setLoadError(error_ instanceof Error ? error_.message : String(error_));
                setLoading(false);
            });
        return () => {
            cancelled = true;
            active.current = false;
        };
    }, [species, reload]);

    async function saveMarks(event: React.FormEvent) {
        event.preventDefault();
        setSaving(true);
        onSavingChange(true);
        setSaveError('');
        try {
            await SaveFieldMarks(species, draft);
            onDraftChange(species, null);
            if (!active.current) return;
            setMarks(draft.trim());
            setEditing(false);
        } catch (error_) {
            if (active.current) setSaveError(error_ instanceof Error ? error_.message : String(error_));
        } finally {
            if (active.current) setSaving(false);
            onSavingChange(false);
        }
    }

    return (
        <div className="hint-area">
            {loading ? <span role="status">Loading field marks...</span> : loadError ? (
                <>
                    <span role="alert">{loadError}</span>
                    <button type="button" className="secondary-button" onClick={() => setReload((current) => current + 1)}>Retry loading field marks</button>
                </>
            ) : (
                <>
                    {marks && <p className="field-marks"><strong>Field marks:</strong> {marks}</p>}
                    {editing ? (
                        <form className="comparison-form" onSubmit={saveMarks}>
                            <label>
                                Field marks for the bird in the photo (do not name it)
                                <textarea value={draft} maxLength={2000} disabled={saving} onChange={(event) => {
                                    const text = event.target.value;
                                    setDraft(text);
                                    onDraftChange(species, text.trim() === marks ? null : text);
                                }} />
                            </label>
                            {saveError && <span role="alert">{saveError}</span>}
                            <div>
                                <button type="submit" className="secondary-button" disabled={saving}>{saving ? 'Saving...' : 'Save field marks'}</button>
                                <button type="button" className="secondary-button" disabled={saving} onClick={() => { onDraftChange(species, null); setSaveError(''); setEditing(false); }}>Cancel</button>
                            </div>
                        </form>
                    ) : (
                        <>
                            <button type="button" className="secondary-button" disabled={!closeProtectionReady} onClick={() => { setDraft(marks); setSaveError(''); setEditing(true); }}>{marks ? 'Edit field marks' : 'Add field marks'}</button>
                            {!closeProtectionReady && <span role="status">Field-mark editing requires window-close protection.</span>}
                        </>
                    )}
                </>
            )}
        </div>
    );
}

function AIHint({ correct, guessed }: { correct: Species; guessed: Species }) {
    const [ai, setAI] = useState<main.SpeciesHint | null>(null);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setAI(null);
        setError('');
        GetSpeciesHint(correct, guessed)
            .then((hint) => { if (!cancelled) setAI(hint); })
            .catch((error_: unknown) => { if (!cancelled) setError(error_ instanceof Error ? error_.message : String(error_)); });
        return () => { cancelled = true; };
    }, [correct, guessed, retry]);

    return (
        <div className="hint-area">
            {ai ? (
                <>
                    <span>AI-selected field mark (may be inaccurate or not distinguish the birds): &quot;{ai.text}&quot;</span>
                    <span>
                        Source: Wikipedia (CC BY-SA).{' '}
                        <a href={ai.guessedSource} target="_blank" rel="noreferrer">Chosen bird</a>
                        {' · '}
                        <a href={ai.correctSource} target="_blank" rel="noreferrer">Bird in photo (reveals answer)</a>
                    </span>
                </>
            ) : error ? (
                <>
                    <span role="alert">{error}</span>
                    <button type="button" className="secondary-button" onClick={() => setRetry((current) => current + 1)}>Retry AI hint</button>
                </>
            ) : <span role="status">Finding an identification hint...</span>}
        </div>
    );
}

function App() {
    const [quiz, setQuiz] = useState<Quiz | null>(null);
    const [photoResult, setPhotoResult] = useState<PhotoResult | null>(null);
    const [imageIndexes, setImageIndexes] = useState<Record<string, number>>({});
    const [answers, setAnswers] = useState<Record<string, string>>({});
    const [fieldMarksDrafts, setFieldMarksDrafts] = useState<Record<string, FieldMarksDraft>>({});
    const [fieldMarksSaving, setFieldMarksSaving] = useState(0);
    const [fieldMarksRevision, setFieldMarksRevision] = useState(0);
    const [exitSaving, setExitSaving] = useState(false);
    const [exitError, setExitError] = useState('');
    const [windowCloseRequested, setWindowCloseRequested] = useState(false);
    const [closeProtectionReady, setCloseProtectionReady] = useState(false);
    const exitDialog = useRef<HTMLDialogElement>(null);
    const [humanHintsEnabled, setHumanHintsEnabled] = useState(() => readHintsEnabled(humanHintsEnabledStorageKey));
    const [aiHintsEnabled, setAIHintsEnabled] = useState(readAIHintsEnabled);
    const [fitWindow, setFitWindow] = useState<Record<string, boolean>>({});
    const [photoCardWidth, setPhotoCardWidth] = useState(readPhotoCardWidth);
    const [error, setError] = useState('');
    const [isOpening, setIsOpening] = useState(false);
    const [isFindingPhotos, setIsFindingPhotos] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [photoProgress, setPhotoProgress] = useState('');
    const [photoDataURLs, setPhotoDataURLs] = useState<Record<string, string>>({});
    const [photoLoadErrors, setPhotoLoadErrors] = useState<Record<string, string>>({});
    const [recentQuizzes, setRecentQuizzes] = useState<RecentQuiz[]>(readRecentQuizzes);
    const [regionNames, setRegionNames] = useState<Record<string, string>>({});
    const requestedRegions = useRef(new Set<string>());

    useEffect(() => {
        const codes = [quiz?.location, ...recentQuizzes.map((recent) => recent.location)]
            .filter((code): code is string => !!code && !requestedRegions.current.has(code));
        for (const code of codes) {
            requestedRegions.current.add(code);
            GetRegionName(code)
                .then((name) => name && setRegionNames((current) => ({ ...current, [code]: name })))
                .catch(() => undefined);
        }
    }, [quiz?.location, recentQuizzes]);

    const regionLabel = (code?: string) => (code && regionNames[code]) || code || '';
    const requestedPhotoURLs = useRef(new Set<string>());
    const [trips, setTrips] = useState<Trip[]>(readTrips);
    const [selectedTripId, setSelectedTripId] = useState('');
    const [editingTripId, setEditingTripId] = useState('');
    const [tripDraft, setTripDraft] = useState({ place: '', date: '' });
    const tripDialog = useRef<HTMLDialogElement>(null);
    const [destinationImages, setDestinationImages] = useState<main.DestinationImage[]>([]);
    const [destinationIndex, setDestinationIndex] = useState(0);
    const [destinationStatus, setDestinationStatus] = useState('');
    const shuffledChoices = useMemo(() => {
        const result: Record<string, Species[]> = {};
        if (!quiz) return result;
        quiz.species.forEach((species, index) => {
            const firstChoice = Math.max(0, Math.min(index - 3, quiz.species.length - 7));
            const choices = quiz.species.slice(firstChoice, firstChoice + 7);
            for (let i = choices.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [choices[i], choices[j]] = [choices[j], choices[i]];
            }
            result[species.speciesCode || species.comName] = choices;
        });
        return result;
    }, [quiz]);
    const sortedTrips = [...trips].sort((a, b) => a.date.localeCompare(b.date));
    const upcomingTrips = sortedTrips.filter((item) => daysUntil(item.date) >= 0);
    const trip = upcomingTrips.find((item) => item.id === selectedTripId) ?? upcomingTrips[0] ?? null;
    const otherTrips = upcomingTrips.filter((item) => item.id !== trip?.id);
    const tripPlace = trip?.place;

    useEffect(() => {
        try {
            window.localStorage.setItem(photoCardWidthStorageKey, String(photoCardWidth));
        } catch {
            return;
        }
    }, [photoCardWidth]);

    useEffect(() => {
        try {
            window.localStorage.setItem(humanHintsEnabledStorageKey, String(humanHintsEnabled));
            window.localStorage.setItem(aiHintsEnabledStorageKey, String(aiHintsEnabled));
        } catch {
            return;
        }
    }, [humanHintsEnabled, aiHintsEnabled]);

    useEffect(() => {
        try {
            window.localStorage.setItem(tripsStorageKey, JSON.stringify(trips));
        } catch {
            // Storage unavailable; trips last for this session only.
        }
    }, [trips]);

    function openDestinationArticle(pageUrl?: string) {
        if (pageUrl?.startsWith('https://en.wikipedia.org/wiki/')) BrowserOpenURL(pageUrl);
    }

    useEffect(() => {
        setDestinationImages([]);
        setDestinationIndex(0);
        setDestinationStatus('');
        if (!tripPlace) return;
        let cancelled = false;
        setDestinationStatus('Finding photos...');
        GetDestinationImages(tripPlace)
            .then((images) => {
                if (cancelled) return;
                setDestinationImages(images ?? []);
                setDestinationStatus(images?.length ? '' : `No Wikipedia photos found for "${tripPlace}". Check the spelling or try a more specific name.`);
            })
            .catch((error_) => {
                if (!cancelled) setDestinationStatus(`Photos unavailable: ${error_ instanceof Error ? error_.message : String(error_)}`);
            });
        return () => { cancelled = true; };
    }, [tripPlace]);

    useEffect(() => {
        if (destinationImages.length < 2) return;
        const timer = window.setInterval(() => setDestinationIndex((current) => (current + 1) % destinationImages.length), 6000);
        return () => window.clearInterval(timer);
    }, [destinationImages]);
    const photoSearchRun = useRef(0);

    useEffect(() => EventsOn('photo-search-progress', (progress: PhotoProgress) => {
        const position = progress.current > 0 ? `${progress.current}/${progress.total} ${progress.species}` : '';
        setPhotoProgress([position, progress.stage].filter(Boolean).join(' · '));
    }), []);

    useEffect(() => {
        let cancelled = false;
        const unsubscribe = EventsOn('window-close-requested', () => setWindowCloseRequested(true));
        EnableCloseConfirmation()
            .then(() => { if (!cancelled) setCloseProtectionReady(true); })
            .catch((error_: unknown) => {
                if (!cancelled) setError(`Could not enable window-close protection: ${error_ instanceof Error ? error_.message : String(error_)}`);
            });
        return () => { cancelled = true; unsubscribe(); };
    }, []);

    useEffect(() => {
        if (!windowCloseRequested || fieldMarksSaving > 0 || exitSaving) return;
        if (Object.keys(fieldMarksDrafts).length > 0) {
            if (!exitDialog.current?.open) {
                setExitError('');
                exitDialog.current?.showModal();
            }
            return;
        }
        exitDialog.current?.close();
        setWindowCloseRequested(false);
        QuitApp().catch((error_: unknown) => setError(`Could not close the app: ${error_ instanceof Error ? error_.message : String(error_)}`));
    }, [windowCloseRequested, fieldMarksDrafts, fieldMarksSaving, exitSaving]);

    useEffect(() => {
        try {
            window.localStorage.setItem(recentQuizStorageKey, JSON.stringify(recentQuizzes));
        } catch {
            return;
        }
    }, [recentQuizzes]);

    useEffect(() => {
        if (!quiz || !photoResult || !isPlaying) return;
        for (const species of quiz.species) {
            const speciesKey = species.speciesCode || species.comName;
            const images = photoResult.photos[speciesKey] || [];
            const imageURL = images[imageIndexes[speciesKey] || 0];
            if (!imageURL || requestedPhotoURLs.current.has(imageURL)) continue;
            requestedPhotoURLs.current.add(imageURL);
            GetPhotoDataURL(imageURL)
                .then((dataURL) => setPhotoDataURLs((current) => ({ ...current, [imageURL]: dataURL })))
                .catch((error_) => setPhotoLoadErrors((current) => ({
                    ...current,
                    [imageURL]: error_ instanceof Error ? error_.message : String(error_),
                })));
        }
    }, [quiz, photoResult, imageIndexes, isPlaying]);

    async function openQuiz() {
        setError('');
        setIsOpening(true);
        try {
            const loaded = await OpenQuiz() as Quiz | null;
            if (loaded) await startQuiz(loaded);
        } catch (error_) {
            setError(error_ instanceof Error ? error_.message : String(error_));
        } finally {
            setIsOpening(false);
        }
    }

    async function openRecentQuiz(path: string) {
        setError('');
        setIsOpening(true);
        try {
            const loaded = await OpenRecentQuiz(path) as Quiz;
            await startQuiz(loaded);
        } catch (error_) {
            setError(error_ instanceof Error ? error_.message : String(error_));
        } finally {
            setIsOpening(false);
        }
    }

    async function startQuiz(quizToStart: Quiz) {
        const searchRun = ++photoSearchRun.current;
        setQuiz(quizToStart);
        setPhotoResult({ photos: {}, warnings: [] });
        setImageIndexes({});
        setAnswers({});
        setError('');
        setIsPlaying(true);
        setIsFindingPhotos(true);

        const missingCodes = quizToStart.species.filter((species) => !species.speciesCode).map((species) => species.comName);
        if (missingCodes.length > 0) {
            const warning = quizToStart.taxonomyWarning || `eBird species codes are unavailable for: ${missingCodes.join(', ')}. Configure the taxonomy path, then reopen the quiz.`;
            setPhotoResult({ photos: {}, warnings: [warning] });
            setIsFindingPhotos(false);
            return;
        }
        setPhotoProgress('Starting photo search');
        try {
            const result = await LoadQuizPhotos(main.Quiz.createFrom(quizToStart)) as PhotoResult;
            if (photoSearchRun.current !== searchRun) return;
            setPhotoResult(result);
            setImageIndexes({});
            setAnswers({});
            const recentEntry = { name: quizToStart.name, path: quizToStart.path, lastRun: Date.now(), location: quizToStart.location };
            setRecentQuizzes((current) => [recentEntry, ...current.filter((item) => item.path !== recentEntry.path)].slice(0, maxRecentQuizzes));
        } catch (error_) {
            if (photoSearchRun.current !== searchRun) return;
            setError(error_ instanceof Error ? error_.message : String(error_));
            setPhotoResult({ photos: {}, warnings: [error_ instanceof Error ? error_.message : String(error_)] });
        } finally {
            if (photoSearchRun.current === searchRun) {
                setIsFindingPhotos(false);
                setPhotoProgress('');
            }
        }
    }

    function openTripDialog() {
        resetTripForm();
        tripDialog.current?.showModal();
    }

    function resetTripForm() {
        setEditingTripId('');
        setTripDraft({ place: '', date: '' });
    }

    function editTrip(item: Trip) {
        setEditingTripId(item.id);
        setTripDraft({ place: item.place, date: item.date });
    }

    function deleteTrip(id: string) {
        setTrips((current) => current.filter((item) => item.id !== id));
        if (editingTripId === id) resetTripForm();
    }

    function saveTrip(event: React.FormEvent) {
        event.preventDefault();
        const place = tripDraft.place.trim();
        if (!place || !tripDraft.date) return;
        if (editingTripId) {
            setTrips((current) => current.map((item) => (item.id === editingTripId ? { ...item, place, date: tripDraft.date } : item)));
        } else {
            setTrips((current) => [...current, { id: newTripId(), place, date: tripDraft.date }]);
        }
        resetTripForm();
    }

    const tripDays = trip ? daysUntil(trip.date) : null;

    function changeAnswer(species: Species, answer: string) {
        const key = species.speciesCode || species.comName;
        setAnswers((current) => ({ ...current, [key]: answer }));
    }

    function updateFieldMarksDraft(species: Species, text: string | null) {
        const key = species.speciesCode || species.comName;
        setFieldMarksDrafts((current) => {
            const next = { ...current };
            if (text === null) delete next[key];
            else next[key] = { species, text };
            return next;
        });
    }

    function finishQuiz() {
        photoSearchRun.current += 1;
        setFieldMarksDrafts({});
        setQuiz(null);
        setPhotoResult(null);
        setImageIndexes({});
        setAnswers({});
        setError('');
        setIsPlaying(false);
        setIsFindingPhotos(false);
        setPhotoProgress('');
    }

    function endQuiz() {
        if (Object.keys(fieldMarksDrafts).length === 0) {
            finishQuiz();
            return;
        }
        setExitError('');
        exitDialog.current?.showModal();
    }

    async function saveDraftsAndEndQuiz() {
        setExitSaving(true);
        setExitError('');
        let savedAny = false;
        try {
            for (const draft of Object.values(fieldMarksDrafts)) {
                await SaveFieldMarks(draft.species, draft.text);
                updateFieldMarksDraft(draft.species, null);
                savedAny = true;
            }
            exitDialog.current?.close();
            finishQuiz();
        } catch (error_) {
            if (savedAny) setFieldMarksRevision((current) => current + 1);
            setExitError(error_ instanceof Error ? error_.message : String(error_));
        } finally {
            setExitSaving(false);
        }
    }

    const period = quiz
        ? quiz.start_month === quiz.end_month
            ? months[quiz.start_month] || 'Not specified'
            : `${months[quiz.start_month] || '?'} to ${months[quiz.end_month] || '?'}`
        : '';
    const photoWarnings = photoResult?.warnings ?? [];

    return (
        <div className="app-shell">
            <header className="topbar">
                <div className="brand-lockup">
                    <span className="brand-mark">
                        <img src={grackleAvatar} alt="Grackle" />
                    </span>
                    <span className="brand-name">PHOTO ID</span>
                </div>
                <span className="topbar-label">FIELD QUIZ</span>
                {quiz && <button className="open-button" disabled={fieldMarksSaving > 0} onClick={endQuiz}>End Quiz</button>}
            </header>

            <main className={quiz && isPlaying && photoResult ? 'main-content main-content-wide' : 'main-content'}>
                {error && <div className="error-message" role="alert">{error}</div>}
                {!quiz ? (
                    <section className="empty-state">
                        <p className="eyebrow">FIELD LIBRARY <span>/</span> READY</p>
                        <div className="empty-layout">
                            <div>
                                <h1>Choose a quiz file</h1>
                                <p className="empty-copy">Open a quiz to review expected bird species.</p>
                                <button className="primary-button" onClick={openQuiz} disabled={isOpening}>
                                    {isOpening ? 'Opening...' : 'Browse quiz files'}
                                </button>
                                {recentQuizzes.length > 0 && (
                                    <section className="recent-quizzes" aria-label="Recent quizzes">
                                        <div className="recent-quizzes-heading">
                                            <p className="section-label">RECENT QUIZZES</p>
                                            <span>LAST {recentQuizzes.length}</span>
                                        </div>
                                        <ol className="recent-quiz-list">
                                            {recentQuizzes.map((recent) => (
                                                <li key={recent.path}>
                                                    <button className="recent-quiz-button" onClick={() => openRecentQuiz(recent.path)} disabled={isOpening || isFindingPhotos}>
                                                        <span className="recent-quiz-region">{regionLabel(recent.location)}</span>
                                                        <strong>{recent.name}</strong>
                                                        <time dateTime={new Date(recent.lastRun).toISOString()}>{formatRecentDate(recent.lastRun)}</time>
                                                    </button>
                                                </li>
                                            ))}
                                        </ol>
                                    </section>
                                )}
                            </div>
                            <div className="trip-panel">
                            <button className="field-stamp" onClick={openTripDialog} aria-label={trip ? `Next trip: ${trip.place}. Click to manage trips.` : 'Add a trip'}>
                                {trip && tripDays !== null ? (
                                    tripDays > 0 ? (
                                        <><span>COUNTDOWN</span><strong>{tripDays}</strong><span>{tripDays === 1 ? 'DAY' : 'DAYS'} UNTIL {trip.place.toUpperCase()}</span></>
                                    ) : (
                                        <><span>TODAY</span><strong>Go!</strong><span>{trip.place.toUpperCase()}</span></>
                                    )
                                ) : (
                                    <><span>NEXT TRIP</span><strong>?</strong><span>CLICK TO SET</span></>
                                )}
                            </button>
                            {otherTrips.length > 0 && (
                                <section className="other-trips" aria-label="Other upcoming trips">
                                    <p className="section-label">ALSO COMING UP</p>
                                    <ul>
                                        {otherTrips.map((item) => (
                                            <li key={item.id}>
                                                <button onClick={() => setSelectedTripId(item.id)} title="Show this trip">
                                                    <span>{item.place}</span>
                                                    <span>{formatTripDate(item.date)}</span>
                                                    <span>{daysUntil(item.date)} {daysUntil(item.date) === 1 ? 'day' : 'days'}</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                            {destinationStatus && <p className="destination-status" role="status">{destinationStatus}</p>}
                            {destinationImages.length > 0 && (
                                <figure className="destination-figure">
                                    <button
                                        className="destination-gallery"
                                        onClick={() => openDestinationArticle(destinationImages[destinationIndex]?.pageUrl)}
                                        aria-label={`Open the Wikipedia article for ${tripPlace}`}
                                        title="Open on Wikipedia"
                                    >
                                        {destinationImages.map((image, index) => (
                                            <img key={image.dataUrl.slice(-64)} src={image.dataUrl} alt={image.caption} className={index === destinationIndex ? 'active' : ''} />
                                        ))}
                                    </button>
                                    <figcaption>{destinationImages[destinationIndex]?.caption}</figcaption>
                                </figure>
                            )}
                            </div>
                        </div>
                    </section>
                ) : isPlaying && photoResult ? (
                    <>
                        <div className="eyebrow">FIELD LIBRARY <span>/</span> PHOTO QUIZ</div>
                        <section className="quiz-heading">
                            <div>
                                <p className="section-label">REGION {regionLabel(quiz.location).toUpperCase() || 'NOT SET'} · {period.toUpperCase()}</p>
                                <h1>Quiz: {quiz.name || 'Untitled quiz'}</h1>
                            </div>
                            <div className="game-actions">
                                <span className="score-tag">
                                    {quiz.species.filter((species) => answers[species.speciesCode || species.comName] === species.comName).length} / {quiz.species.length} IDENTIFIED
                                </span>
                                <label className="photo-size-control" htmlFor="photo-card-width">
                                    <span>Photo size</span>
                                    <input
                                        id="photo-card-width"
                                        type="range"
                                        min="300"
                                        max="640"
                                        step="20"
                                        value={photoCardWidth}
                                        onChange={(event) => setPhotoCardWidth(Number(event.target.value))}
                                        aria-valuetext={`${photoCardWidth} pixels`}
                                    />
                                    <output htmlFor="photo-card-width">{photoCardWidth}px</output>
                                </label>
                                <button
                                    className="secondary-button"
                                    aria-pressed={humanHintsEnabled}
                                    disabled={fieldMarksSaving > 0}
                                    onClick={() => setHumanHintsEnabled((current) => !current)}
                                >
                                    Field marks: {humanHintsEnabled ? 'On' : 'Off'}
                                </button>
                                <button
                                    className="secondary-button"
                                    aria-pressed={aiHintsEnabled}
                                    onClick={() => setAIHintsEnabled((current) => !current)}
                                >
                                    AI hints: {aiHintsEnabled ? 'On' : 'Off'}
                                </button>
                                <button className="secondary-button" disabled={fieldMarksSaving > 0} onClick={() => setIsPlaying(false)}>Quiz details</button>
                            </div>
                        </section>
                        {quiz.notes && <p className="quiz-notes game-notes">{quiz.notes}</p>}
                        {isFindingPhotos && (
                            <div className="media-notice" role="status">{photoProgress || 'Finding photos...'}</div>
                        )}
                        {photoWarnings.length > 0 && (
                            <div className="media-notice">{photoWarnings.join(' · ')}</div>
                        )}
                        <section
                            className="game-grid"
                            aria-label="Bird photo quiz"
                            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${photoCardWidth}px), ${photoCardWidth}px))` }}
                        >
                            {quiz.species.map((species, index) => {
                                const speciesKey = species.speciesCode || species.comName;
                                const images = photoResult.photos[speciesKey] || [];
                                const imageIndex = imageIndexes[speciesKey] || 0;
                                        const imageURL = images[imageIndex];
                                        const photoDataURL = imageURL ? photoDataURLs[imageURL] : '';
                                const answer = answers[speciesKey] || '';
                                const isCorrect = answer === species.comName;
                                const choices = shuffledChoices[speciesKey] ?? [];
                                const isFitWindow = !!fitWindow[speciesKey];
                                const guessed = quiz.species.find((choice) => choice.comName === answer);

                                return (
                                    <article className={isFitWindow ? 'game-card game-card-fit-window' : 'game-card'} key={speciesKey}>
                                        <div className="photo-frame">
                                            {photoDataURL ? (
                                                species.speciesCode ? (
                                                    <a href={speciesURL(species.speciesCode)} target="_blank" rel="noreferrer" aria-label="Open this bird's eBird species page">
                                                        <img src={photoDataURL} alt="Bird to identify" />
                                                    </a>
                                                ) : (
                                                    <img src={photoDataURL} alt="Bird to identify" />
                                                )
                                            ) : images.length > 0 ? (
                                                <div className="photo-placeholder">{imageURL && photoLoadErrors[imageURL] ? 'Photo unavailable' : 'Loading cached photo...'}</div>
                                            ) : (
                                                <div className="photo-placeholder">No photo available</div>
                                            )}
                                        </div>
                                        {photoDataURL && (
                                            <button className="fit-toggle" aria-pressed={isFitWindow} onClick={() => setFitWindow((current) => ({ ...current, [speciesKey]: !isFitWindow }))}>
                                                {isFitWindow ? 'Fit to width' : 'Full Size'}
                                            </button>
                                        )}
                                        <div className="photo-controls">
                                            <button aria-label="Previous photo" disabled={images.length < 2} onClick={() => setImageIndexes((current) => ({ ...current, [speciesKey]: (imageIndex + images.length - 1) % images.length }))}>Previous</button>
                                            <span>{images.length > 0 ? `${imageIndex + 1} / ${images.length}` : 'NO IMAGES'}</span>
                                            <button aria-label="Next photo" disabled={images.length < 2} onClick={() => setImageIndexes((current) => ({ ...current, [speciesKey]: (imageIndex + 1) % images.length }))}>Next</button>
                                        </div>
                                        <div className="answer-area">
                                            <label htmlFor={`answer-${index}`}>
                                                <span className="answer-prompt">
                                                    {species.seenBefore && <span className="seen-dot" role="img" aria-label="Seen before" title="Seen before" />}
                                                    Identify this bird
                                                </span>
                                                {typeof species.frequency === 'number' && Number.isFinite(species.frequency) && (
                                                    <span className="answer-frequency">Frequency: {species.frequency.toFixed(2)}%</span>
                                                )}
                                            </label>
                                            <select
                                                id={`answer-${index}`}
                                                className={answer ? (isCorrect ? 'answer-correct' : 'answer-incorrect') : ''}
                                                value={answer}
                                                onChange={(event) => changeAnswer(species, event.target.value)}
                                            >
                                                <option value="">Choose a species</option>
                                                {choices.map((choice) => (
                                                    <option key={choice.speciesCode || choice.comName} value={choice.comName}>{choice.comName}</option>
                                                ))}
                                            </select>
                                            {answer && <span className={`answer-feedback ${isCorrect ? 'correct' : 'incorrect'}`}>{isCorrect ? 'Correct' : 'Not quite'}</span>}
                                            {humanHintsEnabled && (
                                                <FieldMarks
                                                    key={`${speciesKey}-${fieldMarksRevision}`}
                                                    species={species}
                                                    savedDraft={fieldMarksDrafts[speciesKey]}
                                                    closeProtectionReady={closeProtectionReady}
                                                    onDraftChange={updateFieldMarksDraft}
                                                    onSavingChange={(saving) => setFieldMarksSaving((current) => current + (saving ? 1 : -1))}
                                                />
                                            )}
                                            {aiHintsEnabled && guessed && !isCorrect && (
                                                <AIHint key={guessed.speciesCode || guessed.comName} correct={species} guessed={guessed} />
                                            )}
                                        </div>
                                    </article>
                                );
                            })}
                        </section>
                    </>
                ) : (
                    <>
                        <div className="eyebrow">FIELD LIBRARY <span>/</span> QUIZ PREVIEW</div>
                        <section className="quiz-heading">
                            <div>
                                <p className="section-label">REGION {regionLabel(quiz.location).toUpperCase() || 'NOT SET'} · {period.toUpperCase()}</p>
                                <h1>Quiz details for {quiz.name || 'Untitled quiz'}</h1>
                            </div>
                            <button className="primary-button" onClick={() => (photoResult && !isFindingPhotos ? setIsPlaying(true) : startQuiz(quiz))} disabled={isFindingPhotos}>
                                {isFindingPhotos ? (photoProgress || 'Finding photos...') : 'Return to Quiz'}
                            </button>
                        </section>
                        <section className="summary-strip" aria-label="Quiz details">
                            <div className="summary-item"><span className="summary-label">SEASON</span><strong>{period}</strong></div>
                            <div className="summary-item"><span className="summary-label">REGION</span><strong>{regionLabel(quiz.location) || 'Not specified'}</strong></div>
                            <div className="summary-item"><span className="summary-label">SPECIES</span><strong>{quiz.species.length}</strong></div>
                        </section>
                        {quiz.notes && <p className="quiz-notes">{quiz.notes}</p>}
                        <section className="species-section">
                            <div className="list-heading">
                                <div><p className="section-label">QUIZ CONTENT</p><h2>Species list</h2></div>
                                <span>{String(quiz.species.length).padStart(2, '0')} ENTRIES</span>
                            </div>
                            <div className="media-notice">
                                {photoResult
                                    ? photoWarnings.length > 0
                                        ? photoWarnings.join(' · ')
                                        : `${Object.values(photoResult.photos).flat().length} photos loaded.`
                                    : quiz.taxonomyWarning || `${quiz.species.filter((species) => species.speciesCode).length} eBird species codes resolved.`}
                            </div>
                            <ol className="species-list">
                                {quiz.species.map((species, index) => (
                                    <li className="species-row" key={`${species.comName}-${index}`}>
                                        <span className="species-index">{String(index + 1).padStart(2, '0')}</span>
                                        <div className="species-name">
                                            <div className="species-name-primary">
                                                {species.seenBefore && <span className="seen-dot" role="img" aria-label="Seen before" title="Seen before" />}
                                                <strong>{species.comName}</strong>
                                            </div>
                                            {species.sciName && <span>{species.sciName}</span>}
                                        </div>
                                        <div className="species-details">
                                            {species.frequency !== undefined && species.frequency > 0 && <span>{species.frequency}% frequency</span>}
                                            {species.Habitat && <span>{species.Habitat}</span>}
                                            {species.notes && <span>{species.notes}</span>}
                                        </div>
                                        <div className="species-link">
                                            {species.speciesCode
                                                ? <a href={speciesURL(species.speciesCode)} target="_blank" rel="noreferrer">{species.speciesCode} · eBird</a>
                                                : <span>NO SPECIES CODE</span>}
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    </>
                )}
            </main>
            <dialog ref={exitDialog} className="trip-dialog" aria-labelledby="exit-dialog-title" onCancel={(event) => { if (exitSaving) event.preventDefault(); else setWindowCloseRequested(false); }}>
                <h2 id="exit-dialog-title">Unsaved field marks</h2>
                <p>Save your changes before {windowCloseRequested ? 'closing the app' : 'ending the quiz'}?</p>
                {exitError && <p className="error-message" role="alert">Could not save field marks: {exitError}</p>}
                <div className="trip-dialog-actions">
                    <button type="button" className="primary-button" disabled={exitSaving} onClick={saveDraftsAndEndQuiz}>{exitSaving ? 'Saving...' : windowCloseRequested ? 'Save and close' : 'Save and end'}</button>
                    <button type="button" className="secondary-button" disabled={exitSaving} onClick={() => { exitDialog.current?.close(); finishQuiz(); }}>{windowCloseRequested ? 'Close without saving' : 'End without saving'}</button>
                    <button type="button" className="secondary-button" disabled={exitSaving} onClick={() => { setWindowCloseRequested(false); exitDialog.current?.close(); }}>Cancel</button>
                </div>
            </dialog>
            <dialog ref={tripDialog} className="trip-dialog" aria-labelledby="trip-dialog-title">
                <form onSubmit={saveTrip}>
                    <h2 id="trip-dialog-title">Trips</h2>
                    {sortedTrips.length > 0 && (
                        <ul className="trip-manage-list">
                            {sortedTrips.map((item) => (
                                <li key={item.id}>
                                    <span>{item.place}</span>
                                    <span>{formatTripDate(item.date)}{daysUntil(item.date) < 0 ? ' (passed)' : ''}</span>
                                    <button type="button" className="secondary-button" onClick={() => editTrip(item)}>Edit</button>
                                    <button type="button" className="secondary-button" onClick={() => deleteTrip(item.id)}>Delete</button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="section-label">{editingTripId ? 'EDIT TRIP' : 'ADD A TRIP'}</p>
                    <label>Where<input type="text" value={tripDraft.place} onChange={(event) => setTripDraft((current) => ({ ...current, place: event.target.value }))} placeholder="Country, State, or NWR" required /></label>
                    <label>When<input type="date" value={tripDraft.date} onChange={(event) => setTripDraft((current) => ({ ...current, date: event.target.value }))} required /></label>
                    <div className="trip-dialog-actions">
                        {editingTripId && <button type="button" className="secondary-button" onClick={resetTripForm}>Cancel edit</button>}
                        <button type="submit" className="primary-button">{editingTripId ? 'Save' : 'Add trip'}</button>
                        <button type="button" className="secondary-button" onClick={() => tripDialog.current?.close()}>Done</button>
                    </div>
                </form>
            </dialog>
        </div>
    );
}

export default App;
