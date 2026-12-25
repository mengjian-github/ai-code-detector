"use client";

import { useState } from "react";
import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { sectionsOf } from "./page-data";
import { Section } from "./page-parts";

type Section = NonNullable<NativeRouteProps["content"]["sections"]>[number];

function sectionById(sections: Section[], id: string): Section | undefined {
  return sections.find((section) => section.id === id);
}

function listItems(section: Section | undefined): { title: string; body?: string }[] {
  if (!section) return [];
  const items = (section as { items?: { title: string; body?: string }[] }).items;
  return Array.isArray(items) ? items : [];
}

/**
 * The contact page: how to write in, what a good message carries, what this
 * site cannot help with, and the working form that posts to the site's own
 * Worker (POST /api/_site/contact, stored in D1).
 */
export default function ContactPage({ route, content, config }: NativeRouteProps) {
  const sections = sectionsOf(content);
  const write = sectionById(sections, "write");
  const include = sectionById(sections, "include");
  const notHelp = sectionById(sections, "not-help");

  const [status, setStatus] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload = {
      name: String(data.get("name") ?? "").trim(),
      email: String(data.get("email") ?? "").trim(),
      message: String(data.get("message") ?? "").trim(),
      path: route.path,
    };
    if (!payload.email || !payload.message) {
      setState("error");
      setStatus("Add an email address we can reply to and a message before sending.");
      return;
    }
    setState("sending");
    setStatus("Sending…");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; stored?: boolean };
      if (response.ok && body.stored !== false) {
        setState("sent");
        setStatus("Your message was stored. We read every one and reply by email.");
        form.reset();
      } else {
        setState("error");
        setStatus(body.error ? `Could not send: ${body.error}` : "Could not send your message. Try again, or email us directly.");
      }
    } catch {
      setState("error");
      setStatus("Could not reach the site. Check your connection and try again.");
    }
  }

  return (
    <PageShell config={config} currentPath={route.path}>
      <div className="home-hero">
        <div className="ss-container">
          <h1>{content.h1}</h1>
          <p className="tool-lede">{renderCopy(content.heroText)}</p>
        </div>
      </div>

      <Section labelledBy="contact-write">
        <div className="ss-grid ss-grid--2">
          <div className="ss-point">
            <span className="ss-point__index">01</span>
            <div className="ss-point__body">
              <h2 id="contact-write">{write?.title ?? "What to write about"}</h2>
              <p>{renderCopy(write?.body ?? "")}</p>
              <ul className="ss-list">
                {listItems(write).map((item) => (
                  <li key={item.title}>
                    <strong>{item.title}</strong>
                    {item.body ? <span> — {renderCopy(item.body)}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="ss-point">
            <span className="ss-point__index">02</span>
            <div className="ss-point__body">
              <h2 id="contact-include">{include?.title ?? "What to include so a reply is possible"}</h2>
              <p>{include?.body}</p>
            </div>
          </div>
        </div>
      </Section>

      <Section labelledBy="contact-form-title">
        <div className="ss-grid ss-grid--2">
          <div>
            <header className="ss-section__head">
              <p className="ss-eyebrow">Send a message</p>
              <h2 id="contact-form-title">Write to the owner</h2>
              <p className="ss-lead">
                Every message is kept on this site&apos;s own server and read by the owner. Nothing
                here goes to a third party.
              </p>
            </header>
            <form
              data-shipsite-contact=""
              onSubmit={onSubmit}
              noValidate={false}
              className="ss-form"
            >
              <div className="form-field">
                <label htmlFor="contact-name">Name <span className="ss-muted">(optional)</span></label>
                <input id="contact-name" name="name" type="text" autoComplete="name" placeholder="Your name" />
              </div>
              <div className="form-field">
                <label htmlFor="contact-email">Email</label>
                <input
                  id="contact-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                />
              </div>
              <div className="form-field">
                <label htmlFor="contact-message">Message</label>
                <textarea
                  id="contact-message"
                  name="message"
                  required
                  rows={7}
                  placeholder="What happened, what you expected, and anything we should look at."
                />
              </div>
              <div className="tool-actions">
                <button type="submit" className="btn btn--primary" disabled={state === "sending"}>
                  {state === "sending" ? "Sending…" : "Send message"}
                </button>
              </div>
              <p data-shipsite-status="" role="status" aria-live="polite" className="copy-status">
                {status}
              </p>
            </form>
          </div>

          <div className="ss-point">
            <span className="ss-point__index">03</span>
            <div className="ss-point__body">
              <h2 id="contact-not-help">{notHelp?.title ?? "What this site cannot help with"}</h2>
              <p>{renderCopy(notHelp?.body ?? "")}</p>
            </div>
          </div>
        </div>
      </Section>
    </PageShell>
  );
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
