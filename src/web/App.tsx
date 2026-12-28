import { useEffect, useState } from "react";
import type { StudioState } from "../shared/types.ts";
import { api } from "./api.ts";
import { Mark } from "./Icon.tsx";
import { OpenBlog, TrustBlog } from "./Setup.tsx";
import { Workbench } from "./Workbench.tsx";

export function App() {
  const [state, setState] = useState<StudioState | null>(null);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    api.state().then(setState, (reason: Error) => setError(reason.message));
  }, []);

  if (error) return <main className="setup"><Mark size={44} /><h1>Studio를 열지 못했습니다</h1><p>{error}</p></main>;
  if (!state) return null;
  const opened = (next: StudioState) => {
    setChoosing(false);
    setState(next);
  };
  if (!state.project || choosing) return <OpenBlog initial={state.lastProject ?? ""} onOpened={opened} />;
  if (!state.project.trusted) return <TrustBlog project={state.project} onTrusted={opened} onBack={() => setChoosing(true)} />;
  return <Workbench key={state.project.root} initial={state} onReload={setState} onSwitch={() => setChoosing(true)} />;
}
