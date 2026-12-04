// The mode dropdown at the top left (ux-spec §2.1, §17.1): it replaces the CUISLE wordmark and names the mode in the
// wordmark's type, SYNC UP (the standup screen) or HISTORY. Invariant 4: it is the shared Combobox (menu variant).
import { Combobox } from "../../components/Combobox";
import { Icon } from "../../components/Icon";
import { goHistory, goSyncUp } from "../../state/history";

interface Mode {
  id: "standup" | "history";
  label: string;
  key: string;
  desc: string;
}

const MODES: Mode[] = [
  { id: "standup", label: "Sync up", key: "S", desc: "Today's standup: each speaker, then the whole board" },
  { id: "history", label: "History", key: "H", desc: "One person's tickets over a week, month, quarter or year" },
];

export function ModeSwitch({ mode }: { mode: "standup" | "history" }) {
  const active = MODES.find((m) => m.id === mode) ?? MODES[0]!;
  return (
    <div class="sf-mode">
      <Combobox<Mode>
        id="mode-switcher"
        label="Mode"
        variant="menu"
        value={active}
        options={MODES}
        getKey={(m) => m.id}
        getLabel={(m) => m.label}
        renderOption={(m) => (
          <span class="sf-mode__opt">
            <span class="sf-mode__name">{m.label}</span>
            <kbd class="sf-mode__key">{m.key}</kbd>
            <span class="sf-mode__desc">{m.desc}</span>
          </span>
        )}
        onSelect={(m) => {
          if (m.id === "history") goHistory();
          else goSyncUp();
        }}
        menuLabel={
          <>
            <span class="sr-only">Mode:</span>{" "}
            <span class="sf-header__wordmark">{active.label}</span>
            <Icon name="chevron-down" size={18} />
          </>
        }
      />
    </div>
  );
}
