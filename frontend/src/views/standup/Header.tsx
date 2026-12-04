// Standup header (ux-spec §2.1): the mode dropdown (§17.1), standup tabs, the date standing alone in the middle, then the right cluster
// (Find, sync status, Resync, Update when a newer release is available (ADR 0016), Configure).
// What collapses with width comes from layout/responsive headerCollapse. Sync age uses Date.now() at render only.
import { Icon } from "../../components/Icon";
import { lazy } from "../../components/lazy";
import { tabsAvailableWidth } from "../../layout/tabs";
import { headerCollapse } from "../../layout/responsive";
import { createStandup } from "../../state/config";
import { tabStandups } from "../../state/app";
import { goConfigure, route } from "../../state/route";
import { currentView, switchStandup } from "../../state/standup";
import { cancelSync, startSync, syncStatus } from "../../state/sync";
import { historyStatus, historyView, refreshHistory } from "../../state/history";
import { updateAvailable, updateDialogOpen, updateStatus } from "../../state/update";
import { findKeyLabel, openPalette, paletteOpen } from "../../state/palette";
import { Tabs } from "./Tabs";
import { WORDMARK_WIDTH, dateWidth, dayLabel, historyLabel, rightClusterWidth, syncLabel } from "./headerText";
import { ModeSwitch } from "./ModeSwitch";
import type { HeaderProps } from "./props";

// Rarely opened overlay: lazy chunk fetched the first time the Update dialog opens (architecture §6.1).
const UpdateDialog = lazy(
  () => import("./UpdateDialog").then((m) => m.UpdateDialog),
  () => {
    updateDialogOpen.value = false;
  },
);

export function Header(props: HeaderProps) {
  const { vw } = props;
  const r = route.value;
  const standupId = r.view === "standup" || r.view === "history" ? r.standupId : null;
  const inHistory = r.view === "history";
  const view = currentView.value;
  const status = standupId === null || inHistory ? undefined : syncStatus.value.get(standupId);
  const hst = historyStatus.value;
  const running = inHistory ? hst.state === "fetching" : status?.state === "running";
  // A running sync always shows its progress text, however narrow the window (otherwise only ↻ → × would change).
  const base = headerCollapse(vw);
  const findKey = findKeyLabel();
  const collapse = running ? { ...base, syncLabel: true } : base;
  const update = updateStatus.value;
  const hasUpdate = updateAvailable(update);
  const availW = tabsAvailableWidth(vw, WORDMARK_WIDTH, rightClusterWidth(collapse, hasUpdate) + dateWidth(collapse));
  const label = inHistory ? historyLabel(hst, historyView.value, Date.now()) : syncLabel(status, view?.lastSyncedAt ?? 0, Date.now());
  const prog = inHistory ? hst : status;
  const pct = running && prog && prog.total > 0 ? Math.min(100, Math.round((prog.done / prog.total) * 100)) : null;

  return (
    <header class="sf-header">
      <ModeSwitch mode={inHistory ? "history" : "standup"} />
      <span class="sf-header__rule" aria-hidden="true" />
      <Tabs
        tabs={tabStandups()}
        activeId={standupId ?? 0}
        availW={availW}
        onSelect={(id) => {
          void switchStandup(id);
        }}
        onAdd={() => {
          void createStandup();
        }}
      />
      <span class="sf-header__spacer" />
      {collapse.date && view ? <span class="sf-header__date">{dayLabel(view.today)}</span> : null}
      <span class="sf-header__spacer" />
      {standupId === null ? null : (
        <div class="sf-header__sync">
          {collapse.syncLabel ? (
            <span
              class="sf-header__label"
              data-alert={label.alert ? "true" : "false"}
              data-running={running ? "true" : "false"}
              role="status"
            >
              {label.text}
            </span>
          ) : null}
          <button
            type="button"
            class="sf-header__configure sf-header__find"
            aria-label={`Find a ticket or run a command (${findKey})`}
        aria-expanded={paletteOpen.value !== null}
            onClick={() => openPalette()}
          >
            <Icon name="search" size={20} strokeWidth={2.2} />
            {collapse.configureLabel ? (
              <>
                <span>Find</span>
                <kbd class="sf-header__kbd" aria-hidden="true" data-key={findKey} />
              </>
            ) : null}
          </button>
          {inHistory ? (
            <button
              type="button"
              class="sf-header__configure"
              aria-label="Refresh history (R)"
              title={label.text}
              onClick={() => refreshHistory()}
            >
              <Icon name="resync" size={20} strokeWidth={2.2} />
              {collapse.configureLabel ? <span>Refresh</span> : null}
            </button>
          ) : running ? (
            <button
              type="button"
              class="sf-header__configure"
              aria-label="Cancel sync"
              title={label.text}
              onClick={() => {
                void cancelSync(standupId!);
              }}
            >
              <Icon name="close" size={20} strokeWidth={2.2} />
              {collapse.configureLabel ? <span>Cancel</span> : null}
            </button>
          ) : (
            <button
              type="button"
              class="sf-header__configure"
              aria-label="Resync (R)"
              title={label.text}
              onClick={() => {
                void startSync(standupId!, "incremental");
              }}
            >
              <Icon name="resync" size={20} strokeWidth={2.2} />
              {collapse.configureLabel ? <span>Resync</span> : null}
            </button>
          )}
        </div>
      )}
      {hasUpdate && update.available ? (
        <button
          type="button"
          class="sf-header__configure sf-header__update"
          aria-label={`Update to ${update.available.version}`}
          title={`Cuisle ${update.available.version} is available`}
          onClick={() => {
            updateDialogOpen.value = true;
          }}
        >
          <Icon name="download" size={20} strokeWidth={2.2} />
          {collapse.configureLabel ? <span>Update</span> : null}
        </button>
      ) : null}
      <button type="button" class="sf-header__configure" aria-label="Configure" onClick={() => goConfigure(null)}>
        <Icon name="sliders" size={20} strokeWidth={2.2} />
        {collapse.configureLabel ? <span>Configure</span> : null}
      </button>
      {running ? (
        <div
          class="sf-header__progress"
          role="progressbar"
          aria-label={inHistory ? "History search progress" : "Sync progress"}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
          data-indeterminate={pct === null ? "true" : "false"}
        >
          <span style={pct === null ? undefined : `width:${pct}%`} />
        </div>
      ) : null}
      {hasUpdate && updateDialogOpen.value ? <UpdateDialog /> : null}
    </header>
  );
}
