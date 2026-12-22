import { createRoot } from "react-dom/client";
import "../editor/editor.css";
import "./popout.css";
import { Popout } from "./Popout";

createRoot(document.getElementById("root")!).render(<Popout />);
