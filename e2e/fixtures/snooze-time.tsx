// Actual production dialog with synthetic values only; no service binding.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import SnoozeModal from "../../src/components/SnoozeModal";
import type { SnoozeSelection } from "../../src/lib/snooze-selection";

function Fixture() {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<SnoozeSelection | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <main className="p-4">
      <button ref={opener} onClick={() => setOpen(true)}>
        スヌーズを開く
      </button>
      <output aria-label="選択された時刻">{JSON.stringify(selection)}</output>
      {open && (
        <SnoozeModal
          articleTitle="Synthetic article"
          onSnooze={(value) => {
            setSelection(value);
            return true;
          }}
          onClose={() => setOpen(false)}
          returnFocusEl={opener.current}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
