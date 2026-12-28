import "@fontsource-variable/overpass/index.css";
import "./style.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Shop } from "../../server/types.ts";
import { api } from "./api.ts";
import { Book } from "./Book.tsx";
import { Manage } from "./Manage.tsx";
import { Owner } from "./Owner.tsx";
import { Toasts } from "./parts.tsx";

export function go(path: string, state: object = {}) {
  history.pushState(state, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const read = () => setPath(location.pathname);
    addEventListener("popstate", read);
    return () => removeEventListener("popstate", read);
  }, []);
  return path;
}

function App() {
  const path = usePath();
  const [shop, setShop] = useState<Shop | null>(null);
  const [error, setError] = useState("");
  const isOwner = path.startsWith("/owner");

  useEffect(() => {
    api<Shop>("GET", "/shop").then(
      (found) => {
        setShop(found);
        document.title = found.name || "Slotwell";
      },
      (problem: Error) => setError(problem.message),
    );
  }, [isOwner]);

  if (error) return <main className="lonely"><h1>Slotwell</h1><p>{error}</p><button className="main" onClick={() => location.reload()}>Try again</button></main>;
  if (!shop) return null;
  if (isOwner) return <Owner ready={shop.ready} />;
  if (!shop.ready) return <main className="lonely"><h1>Slotwell</h1><p>This booking page is not set up yet. The owner finds the setup link in the window where the server was started.</p></main>;
  const token = path.match(/^\/b\/([\w-]+)$/)?.[1];
  return token ? <Manage key={token} shop={shop} token={token} /> : <Book shop={shop} />;
}

createRoot(document.getElementById("app")!).render(<Toasts><App /></Toasts>);
