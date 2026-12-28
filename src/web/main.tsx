import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { connectWindow } from "./app-window.ts";

connectWindow();
createRoot(document.getElementById("root") as HTMLElement).render(<App />);
