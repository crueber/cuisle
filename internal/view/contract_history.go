package view

// History mode (docs/features/history/PLAN.md; ux-spec §17): one person's tickets over a rolling period, for the
// Timeline and Journal views. Go computes every time, lane, outcome, event and bucket here; TS only lays them out.

// History periods, scopes and views.
const (
	PeriodWeek    = "week"
	PeriodMonth   = "month"
	PeriodQuarter = "quarter"
	PeriodYear    = "year"

	ScopeBoard = "board"
	ScopeSite  = "site"

	HistoryTimeline = "timeline"
	HistoryJournal  = "journal"
)

// PeriodDays is the length of each rolling period in local days.
var PeriodDays = map[string]int{PeriodWeek: 7, PeriodMonth: 30, PeriodQuarter: 91, PeriodYear: 365}

// PersonHistoryView is the History screen for one person, period and scope.
type PersonHistoryView struct {
	StandupID int64         `json:"standupId"`
	Person    HistoryPerson `json:"person"`
	Period    string        `json:"period"` // week|month|quarter|year
	Offset    int           `json:"offset"` // 0 = the period ending today; 1 = the one before it; …
	Scope     string        `json:"scope"`  // board|site
	BoardName string        `json:"boardName"`
	// From and To are the local days the period covers (YYYY-MM-DD, inclusive); FromMs and ToMs the instants that bound
	// it (local midnight of From, local midnight after To). Label is the period as the title shows it.
	From   string `json:"from"`
	To     string `json:"to"`
	FromMs int64  `json:"fromMs"`
	ToMs   int64  `json:"toMs"`
	NowMs  int64  `json:"nowMs"` // the build time (the today line); may be past ToMs for an earlier period
	Label  string `json:"label"`
	// Resolution is the axis unit: day (week, month), week (quarter) or month (year). Ticks carry every unit start in the
	// period; TS picks which labels fit.
	Resolution string        `json:"resolution"`
	Ticks      []HistoryTick `json:"ticks"`
	Lanes      []LaneInfo    `json:"lanes"` // the standup's lanes, walk order, with Done last (labels and colours)
	Rows       []HistoryRow  `json:"rows"`  // Still open, then Done, then Handed off; each by when the person first had it in the period
	// Journal is every bucket of the period, newest first (empty ones too): a day (week, month), a Monday-started week
	// (quarter) or a calendar month (year).
	Journal []HistoryBucket `json:"journal"`
	Counts  HistoryCounts   `json:"counts"`
	People  []HistoryPerson `json:"people"` // the rail: the standup's speakers, plus the shown person when not one of them
	Fetch   HistoryFetch    `json:"fetch"`
	// IssueURLPrefix + key opens a ticket in the source.
	IssueURLPrefix string `json:"issueUrlPrefix"`
}

// HistoryPerson is one person in the rail and the title. Count is the number of tickets their stored fetch for this
// period and scope shows; -1 = never fetched (the rail draws no number and never fetches for it).
type HistoryPerson struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	First    string `json:"first"`
	Initials string `json:"initials"`
	Speaker  bool   `json:"speaker"`
	Count    int    `json:"count"`
}

// HistoryTick is one axis unit start: a local day, Monday or month 1st. Major ticks (Mondays on a day axis, January on
// a month axis) get a fuller label.
type HistoryTick struct {
	At      int64  `json:"at"`
	Label   string `json:"label"`
	Major   bool   `json:"major"`
	Weekend bool   `json:"weekend"` // a Saturday or Sunday (day axis only; shaded when the standup shades weekends)
}

// HistoryRow is one ticket on the Timeline.
type HistoryRow struct {
	IssueID    int64  `json:"issueId"` // opens the ticket modal
	Key        string `json:"key"`
	Summary    string `json:"summary"`
	Type       string `json:"type"` // story|bug|task|spike|subtask|epic|other
	Lane       string `json:"lane"` // the lane it is in at the end of the period (or now)
	StatusName string `json:"statusName"`
	// Outcome: "open" (still the person's and not done at the period's end), "done" (finished while theirs) or "handed"
	// (someone else had it at the end, or finished it).
	Outcome string `json:"outcome"`
	DoneAt  int64  `json:"doneAt"` // when it was finished (0 = not done by the period's end)
	// HandedTo is who had it right after the person last did ("" with HandedToName "" = unassigned); outcome handed only.
	HandedTo         string `json:"handedTo"`
	HandedToName     string `json:"handedToName"`
	HandedToInitials string `json:"handedToInitials"`
	// FirstAt is when the person first had it in the period (sort key); OpenDays counts local days from when they
	// started it (or first had it) to the period's end, for an open ticket.
	FirstAt  int64             `json:"firstAt"`
	OpenDays int               `json:"openDays"`
	Segments []HistorySegment  `json:"segments"` // clipped to the period; never the Done lane (DoneAt marks it)
	Times    []HistoryLaneTime `json:"times"`    // time in each lane within the period, walk order (the tooltip)
}

// HistorySegment is a stretch of one lane and one owner. Mine is false for the parts someone else (or nobody) had it:
// those are drawn hatched, with OwnerInitials.
type HistorySegment struct {
	Lane          string `json:"lane"`
	From          int64  `json:"from"`
	To            int64  `json:"to"`
	Mine          bool   `json:"mine"`
	OwnerInitials string `json:"ownerInitials"`
}

// HistoryLaneTime is the time a ticket spent in one lane within the period.
type HistoryLaneTime struct {
	Lane  string `json:"lane"`
	Label string `json:"label"`
	Ms    int64  `json:"ms"`
}

// HistoryBucket is one Journal band.
type HistoryBucket struct {
	From     int64          `json:"from"`
	To       int64          `json:"to"`
	Label    string         `json:"label"` // "Wed 2 Dec", "Week of 23 Nov", "November 2026"
	Finished int            `json:"finished"`
	Started  int            `json:"started"`
	Events   []HistoryEvent `json:"events"` // newest first
}

// HistoryEvent is one Journal card. Row indexes PersonHistoryView.Rows.
type HistoryEvent struct {
	At   int64  `json:"at"`
	Kind string `json:"kind"` // started|finished|handed|received|assigned
	Row  int    `json:"row"`
	// Other is the other person of a hand-off: who it went to (handed) or came from (received); "" = unassigned.
	Other         string `json:"other"`
	OtherName     string `json:"otherName"`
	OtherInitials string `json:"otherInitials"`
}

// HistoryCounts are the title's numbers.
type HistoryCounts struct {
	Tickets int `json:"tickets"`
	Done    int `json:"done"`
	Open    int `json:"open"`
	Handed  int `json:"handed"`
}

// HistoryFetch describes the stored search this view was built from. FetchedAt 0 = never fetched for exactly this
// period and scope: the view then shows what is already local, and says so.
type HistoryFetch struct {
	FetchedAt int64 `json:"fetchedAt"`
	Total     int   `json:"total"`    // issues the search returned
	Hydrated  int   `json:"hydrated"` // of those, fetched in full this time (new or changed)
}

// HistoryProgress is the payload of the history:progress event while a fetch runs.
type HistoryProgress struct {
	StandupID int64  `json:"standupId"`
	Person    string `json:"person"`
	Phase     string `json:"phase"` // search|issues|changelog|content|apply
	Done      int    `json:"done"`
	Total     int    `json:"total"`
}
