// History mode (ux-spec §17; docs/features/history/PLAN.md): one person's tickets over a rolling week, month, quarter
// or year, as a Timeline (one row per ticket) or a Journal (what happened per day, week or month). A lazy chunk. The
// screen paints from what is stored and the full search replaces it when it lands (state/history).
import "../../styles/standup-frame.css";
import "./history.css";
import type { HistoryDisplay, HistoryPeriod, HistoryPerson, HistoryScope, PersonHistoryView, UserOption } from "../../api/types";
import { api, toAppError } from "../../api/index";
import { showToast } from "../../state/ui";
import { countsText } from "./countsText";
import { drawTimelinePng, imageName } from "./timelineImage";
import { useState } from "preact/hooks";
import { Combobox } from "../../components/Combobox";
import { Icon } from "../../components/Icon";
import { Segmented } from "../../components/Segmented";
import { mainPadding, mainWidth, railMode } from "../../layout/responsive";
import {
  MAX_OFFSET,
  historyOffset,
  historyStatus,
  historyView,
  prefsOf,
  setHistoryDisplay,
  setHistoryPeriod,
  setHistoryPerson,
  setHistoryScope,
  stepHistory,
} from "../../state/history";
import { route } from "../../state/route";
import { currentView } from "../../state/standup";
import { Header } from "../standup/Header";
import { useViewport } from "../useViewport";
import { HistoryJournal } from "./HistoryJournal";
import { HistoryTimeline } from "./HistoryTimeline";

const PERIOD_OPTIONS: { value: HistoryPeriod; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "Year" },
];

export { countsText };

/** "Save PNG": the whole Timeline (every row) with the name and counts, drawn on a canvas, saved to Downloads. */
async function saveTimelinePng(v: PersonHistoryView, width: number, shadeWeekends: boolean): Promise<void> {
  try {
    const png = await drawTimelinePng(v, width, shadeWeekends);
    const path = await api().history.saveImage(imageName(v), png);
    showToast({ message: `Saved to Downloads: ${path.split(/[\\/]/).pop() ?? path}`, timeoutMs: 6000 });
  } catch (e) {
    showToast({ message: toAppError(e).message || "The image could not be saved.", timeoutMs: 6000 });
  }
}

function HistoryRail({ v, mode }: { v: PersonHistoryView | null; mode: "full" | "compact" }) {
  const r = route.value;
  const standupId = r.view === "history" ? r.standupId : 0;
  const people = v?.people ?? [];
  const selected = v?.person.id ?? null;
  const full = mode === "full";
  const count = (p: HistoryPerson) => (p.count >= 0 ? String(p.count) : "");
  return (
    <nav aria-label="People" class={`sf-rail sf-rail--${mode} hs-rail`}>
      {full ? <div class="sf-rail__caps">{v?.scope === "site" ? "People · all of Jira" : "People"}</div> : null}
      {people.map((p) => (
        <button
          key={p.id}
          type="button"
          class="sf-rail__item"
          aria-pressed={selected === p.id ? "true" : "false"}
          aria-label={full ? undefined : `${p.initials} ${count(p)} — ${p.name}`}
          title={p.count >= 0 ? `${p.name}: ${p.count} in this period` : `${p.name}: not searched for this period yet`}
          onClick={() => setHistoryPerson(p.id)}
        >
          <span class={full ? "sf-rail__first" : "sf-rail__initials"}>{full ? p.first : p.initials}</span>{" "}
          <span class="sf-rail__count">{count(p)}</span>
        </button>
      ))}
      {full ? (
        <div class="hs-anyone">
          <Combobox<UserOption>
            id="history-anyone"
            label="Anyone in this space"
            value={null}
            load={(q) => (standupId ? api().connection.searchUsers(standupId, q) : Promise.resolve([]))}
            minChars={1}
            getKey={(u) => u.accountId}
            getLabel={(u) => u.displayName}
            placeholder="+ Anyone…"
            clearOnSelect
            onSelect={(u) => setHistoryPerson(u.accountId)}
          />
        </div>
      ) : null}
      {full ? (
        <div class="sf-rail__hint">
          <span>↑ ↓ person</span> <span>W M Q Y period</span> <span>[ ] earlier · later</span> <span>V timeline ⇄ journal</span>{" "}
          <span>S sync up</span>
        </div>
      ) : null}
    </nav>
  );
}

export function HistoryScreen() {
  const { vw, cvw, cvh, cscale } = useViewport();
  const r = route.value;
  const standupId = r.view === "history" ? r.standupId : 0;
  const prefs = prefsOf(standupId);
  const v = historyView.value;
  const status = historyStatus.value;
  const shown = v && v.standupId === standupId ? v : null;
  const mode = railMode(cvw);
  const mainW = mainWidth(cvw);
  const pad = mainPadding(cvw, cvh);
  const offset = historyOffset.value;
  const display: HistoryDisplay = prefs.display;
  const scope: HistoryScope = prefs.scope;
  const boardLabel = shown?.boardName ? shown.boardName.replace(/ board$/i, "") + " board" : "Board";
  const name = shown?.person.name ?? "";
  const shade = currentView.value?.options.shadeWeekends ?? true;
  const [saving, setSaving] = useState(false);

  return (
    <div class="sf-screen hs-screen">
      <Header vw={vw} />
      <div class="sf-body" style={{ "--zoom": 1 }}>
        <HistoryRail v={shown} mode={mode} />
        <main class="sf-main hs-main" style={`padding:${pad.top * cscale}px ${pad.x * cscale}px 0`}>
          <div class="hs-title">
            <h1 class="hs-name">{name}</h1>
            <span class="hs-spacer" />
            <Segmented<HistoryPeriod>
              id="history-period"
              label="Period"
              value={prefs.period}
              options={PERIOD_OPTIONS}
              onChange={(p) => setHistoryPeriod(p)}
              toggle
            />
            <span class="hs-period">
              <button type="button" class="hs-step" aria-label="Earlier period ([)" disabled={offset >= MAX_OFFSET} onClick={() => stepHistory(1)}>
                ‹
              </button>
              <span class="hs-period__label">{shown?.label ?? ""}</span>
              <button type="button" class="hs-step" aria-label="Later period (])" disabled={offset <= 0} onClick={() => stepHistory(-1)}>
                ›
              </button>
            </span>
          </div>
          <div class="hs-bar">
            <span class="hs-counts">{shown ? countsText(shown) : ""}</span>
            <span class="hs-spacer" />
            {display === "timeline" && shown && shown.rows.length > 0 ? (
              <button
                type="button"
                class="hs-save"
                disabled={saving}
                title="Save the whole Timeline, every row, with the name and counts, as a PNG in Downloads"
                onClick={() => {
                  setSaving(true);
                  void saveTimelinePng(shown, mainW, shade).finally(() => setSaving(false));
                }}
              >
                <Icon name="download" size={16} strokeWidth={2.2} />
                {saving ? "Saving…" : "Save PNG"}
              </button>
            ) : null}
            <span class="hs-bar__label" aria-hidden="true">
              View
            </span>
            <Segmented<HistoryDisplay>
              id="history-view"
              label="View"
              value={display}
              options={[
                { value: "timeline", label: "Timeline" },
                { value: "journal", label: "Journal" },
              ]}
              onChange={(d) => setHistoryDisplay(d)}
              toggle
            />
            <span class="hs-bar__label" aria-hidden="true">
              Scope
            </span>
            <Segmented<HistoryScope>
              id="history-scope"
              label="Scope"
              value={scope}
              options={[
                { value: "board", label: boardLabel },
                { value: "site", label: "All of Jira" },
              ]}
              onChange={(s) => setHistoryScope(s)}
              toggle
            />
          </div>
          {!shown ? (
            <p class="hs-empty">{status.state === "failed" ? status.error : "Loading…"}</p>
          ) : shown.rows.length === 0 ? (
            <p class="hs-empty">
              {status.state === "fetching"
                ? `Searching Jira for ${shown.person.first}'s tickets…`
                : `Nothing was ${shown.person.first}'s in this period${shown.scope === "board" ? " on this board" : ""}.`}
            </p>
          ) : display === "journal" ? (
            <HistoryJournal v={shown} mainW={mainW} />
          ) : (
            <HistoryTimeline v={shown} mainW={mainW} vh={cvh} shadeWeekends={shade} />
          )}
        </main>
      </div>
    </div>
  );
}
