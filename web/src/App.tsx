import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { Dashboard } from "./components/Dashboard";
import { DocumentStudio } from "./components/DocumentStudio";
import { Layout } from "./components/Layout";
import { MockInbox } from "./components/MockInbox";
import { SigningPortal } from "./components/SigningPortal";
import { WebhookConsole } from "./components/WebhookConsole";
import type { HealthResponse } from "./types";

export default function App() {
  const [path, setPath] = useState(() => window.location.pathname);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const navigate = useCallback((to: string) => {
    if (to === window.location.pathname) return;
    window.history.pushState({}, "", to);
    setPath(to);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      setHealth(await api.health());
    } catch {
      // Server may still be starting
    }
  }, []);

  // Standalone signatory portal (`/s/:processKey/:signeeKey`) has its own distraction-free shell.
  const signeeMatch = /^\/s\/([^/]+)\/([^/]+)\/?$/.exec(path);

  useEffect(() => {
    if (signeeMatch) return undefined;
    void refreshHealth();
    const timer = setInterval(() => void refreshHealth(), 5000);
    return () => clearInterval(timer);
  }, [Boolean(signeeMatch), refreshHealth]);

  if (signeeMatch) {
    return <SigningPortal processKey={signeeMatch[1]} signeeKey={signeeMatch[2]} />;
  }

  const docMatch = /^\/documents\/([^/]+)\/?$/.exec(path);
  const procMatch = /^\/signing\/([^/]+)\/?$/.exec(path);

  let content;
  if (docMatch) {
    content = (
      <DocumentStudio
        docId={docMatch[1]}
        health={health}
        onNavigate={navigate}
        onChanged={() => void refreshHealth()}
      />
    );
  } else if (procMatch) {
    content = (
      <DocumentStudio
        processKey={procMatch[1]}
        health={health}
        onNavigate={navigate}
        onChanged={() => void refreshHealth()}
      />
    );
  } else if (path.startsWith("/inbox")) {
    content = <MockInbox onChanged={() => void refreshHealth()} />;
  } else if (path.startsWith("/webhooks")) {
    content = <WebhookConsole health={health} onChanged={() => void refreshHealth()} />;
  } else {
    content = <Dashboard onNavigate={navigate} onChanged={() => void refreshHealth()} />;
  }

  return (
    <Layout path={path} onNavigate={navigate} health={health}>
      {content}
    </Layout>
  );
}
