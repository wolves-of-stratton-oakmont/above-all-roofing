"use client";

/**
 * The control panel form.
 *
 * Optimised for one job: on a phone call, type a company name, press Enter, and
 * have the live website say that name before the sentence is finished.
 *
 * • Enter in any single-line field submits (native form behaviour).
 * • Cmd/Ctrl+Enter submits from anywhere, including the towns textarea.
 * • Blank a field to clear that override and fall back to the real Above All
 *   Roofing value; "Reset everything" blanks them all at once.
 * • The header and footer wrapping this page are the real site chrome, so the
 *   logo above the form updates the moment a save lands — the fastest possible
 *   confirmation that it worked.
 */

import { useActionState, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { cn } from "@/lib/cn";
import { siteDefaults, type Site } from "@/lib/site";
import type { SiteOverrides, StoreStatus } from "@/lib/siteStore";
import { saveSiteConfig } from "@/app/ops/actions";
import { INITIAL_SAVE_STATE, type SaveState } from "@/app/ops/saveState";

const fieldBase =
  "w-full rounded-[var(--radius-sm)] border bg-[var(--color-chalk-50)] px-3.5 py-2.5 " +
  "text-base text-[var(--color-ink)] placeholder:text-[var(--color-slate-400)] " +
  "transition-colors duration-[var(--dur-fast)] " +
  "focus:border-[var(--color-copper-500)] focus:bg-white";
const errorRing = "border-[var(--color-danger)] focus:border-[var(--color-danger)]";

export function OpsPanel({
  opsKey,
  overrides,
  status,
  live,
}: {
  opsKey: string;
  overrides: SiteOverrides;
  status: StoreStatus;
  live: Site;
}) {
  const [state, formAction, pending] = useActionState<SaveState, FormData>(
    saveSiteConfig,
    INITIAL_SAVE_STATE,
  );

  // Controlled so "Reset everything" can blank every field in one click.
  const [values, setValues] = useState({
    name: overrides.name ?? "",
    phone: overrides.phone ?? "",
    email: overrides.email ?? "",
    serviceAreas: (overrides.serviceAreas ?? []).join("\n"),
    region: overrides.region ?? "",
    regionShort: overrides.regionShort ?? "",
  });

  const formRef = useRef<HTMLFormElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);

  // Land on the panel ready to type the next prospect's name.
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  // Move focus to the result so it is announced, and so Enter is ready again.
  useEffect(() => {
    if (state.status !== "idle") statusRef.current?.focus();
  }, [state]);

  const set = (key: keyof typeof values) => (value: string) =>
    setValues((v) => ({ ...v, [key]: value }));

  function onKeyDown(event: React.KeyboardEvent<HTMLFormElement>) {
    // Cmd/Ctrl+Enter saves from any field, including the textarea.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  const err = (field: string) => state.fieldErrors?.[field];

  return (
    <div className="container-site py-12 sm:py-16">
      <div className="mx-auto max-w-3xl">
        {/* Heading */}
        <div>
          <span className="eyebrow">Private · not indexed</span>
          <h1 className="mt-3 font-display text-3xl font-extrabold text-[var(--color-slate-800)] sm:text-4xl">
            Site control
          </h1>
          <p className="mt-3 text-[var(--color-slate-500)]">
            Changes go live for every visitor as soon as you save. Leave a field
            blank to fall back to the {siteDefaults.name} default.
          </p>
        </div>

        {/* Store status — says plainly whether a save will actually stick. */}
        <div
          className={cn(
            "mt-7 flex items-start gap-3 rounded-[var(--radius-md)] border px-4 py-3 text-sm",
            status.writable
              ? "border-[var(--color-slate-200)] bg-[var(--color-chalk-50)] text-[var(--color-slate-600)]"
              : "border-[color-mix(in_srgb,var(--color-danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] text-[var(--color-danger)]",
          )}
        >
          <Icon
            name={status.writable ? "ShieldCheck" : "ShieldAlert"}
            size={17}
            className="mt-0.5 shrink-0"
            aria-hidden
          />
          <span>{status.detail}</span>
        </div>

        <form
          ref={formRef}
          action={formAction}
          onKeyDown={onKeyDown}
          className="mt-8 rounded-[var(--radius-lg)] border border-[var(--color-slate-100)] bg-[var(--color-chalk-50)] p-6 shadow-[var(--shadow-sm)] sm:p-8"
        >
          {/* The key travels with the request and is re-verified server-side. */}
          <input type="hidden" name="key" value={opsKey} />

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <OpsField
              className="sm:col-span-2"
              id="ops-name"
              label="Company name"
              hint={`Default: ${siteDefaults.name}`}
              error={err("name")}
            >
              <input
                ref={nameRef}
                id="ops-name"
                name="name"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={siteDefaults.name}
                value={values.name}
                onChange={(e) => set("name")(e.target.value)}
                aria-invalid={Boolean(err("name"))}
                className={cn(fieldBase, err("name") && errorRing)}
              />
            </OpsField>

            <OpsField
              id="ops-phone"
              label="Phone number"
              hint={`Default: ${siteDefaults.phone.display}`}
              error={err("phone")}
            >
              <input
                id="ops-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder={siteDefaults.phone.display}
                value={values.phone}
                onChange={(e) => set("phone")(e.target.value)}
                aria-invalid={Boolean(err("phone"))}
                className={cn(fieldBase, err("phone") && errorRing)}
              />
            </OpsField>

            <OpsField
              id="ops-email"
              label="Email"
              hint={`Default: ${siteDefaults.email.display}`}
              error={err("email")}
            >
              <input
                id="ops-email"
                name="email"
                type="email"
                autoComplete="off"
                spellCheck={false}
                placeholder={siteDefaults.email.display}
                value={values.email}
                onChange={(e) => set("email")(e.target.value)}
                aria-invalid={Boolean(err("email"))}
                className={cn(fieldBase, err("email") && errorRing)}
              />
            </OpsField>

            <OpsField
              className="sm:col-span-2"
              id="ops-areas"
              label="Service areas"
              hint="One town per line — the first is the home base"
              error={err("serviceAreas")}
            >
              <textarea
                id="ops-areas"
                name="serviceAreas"
                rows={7}
                autoComplete="off"
                spellCheck={false}
                placeholder={"Austin\nRound Rock\nCedar Park\nPflugerville"}
                value={values.serviceAreas}
                onChange={(e) => set("serviceAreas")(e.target.value)}
                aria-invalid={Boolean(err("serviceAreas"))}
                className={cn(
                  fieldBase,
                  "resize-y font-mono text-sm leading-relaxed",
                  err("serviceAreas") && errorRing,
                )}
              />
            </OpsField>

            <OpsField
              id="ops-region"
              label="Region / state"
              hint={`Default: ${siteDefaults.region}`}
              error={err("region")}
            >
              <input
                id="ops-region"
                name="region"
                type="text"
                autoComplete="off"
                placeholder={siteDefaults.region}
                value={values.region}
                onChange={(e) => set("region")(e.target.value)}
                aria-invalid={Boolean(err("region"))}
                className={cn(fieldBase, err("region") && errorRing)}
              />
            </OpsField>

            <OpsField
              id="ops-region-short"
              label="Region code"
              hint={`Default: ${siteDefaults.regionShort}`}
              error={err("regionShort")}
            >
              <input
                id="ops-region-short"
                name="regionShort"
                type="text"
                autoComplete="off"
                placeholder={siteDefaults.regionShort}
                value={values.regionShort}
                onChange={(e) => set("regionShort")(e.target.value)}
                aria-invalid={Boolean(err("regionShort"))}
                className={cn(fieldBase, err("regionShort") && errorRing)}
              />
            </OpsField>
          </div>

          <div className="mt-7 flex flex-col gap-4 sm:flex-row sm:items-center">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-[var(--color-copper-500)] px-6 font-semibold text-white shadow-[var(--shadow-copper)] transition-colors hover:bg-[var(--color-copper-600)] disabled:opacity-60"
            >
              {pending ? "Publishing…" : "Publish — go live"}
              {!pending ? <Icon name="ArrowRight" size={18} aria-hidden /> : null}
            </button>

            <button
              type="button"
              onClick={() =>
                setValues({
                  name: "",
                  phone: "",
                  email: "",
                  serviceAreas: "",
                  region: "",
                  regionShort: "",
                })
              }
              className="text-sm font-semibold text-[var(--color-slate-500)] underline-offset-4 hover:text-[var(--color-copper-600)] hover:underline"
            >
              Reset everything
            </button>

            <p className="font-mono text-xs uppercase tracking-[0.14em] text-[var(--color-slate-400)] sm:ml-auto">
              ⌘/Ctrl + ⏎
            </p>
          </div>

          {/* Result — focused on change so it is announced immediately. */}
          <p
            ref={statusRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className={cn(
              "mt-5 flex items-center gap-2 text-sm outline-none",
              state.status === "saved" && "text-[var(--color-success)]",
              state.status === "error" && "text-[var(--color-danger)]",
              state.status === "idle" && "sr-only",
            )}
          >
            {state.status !== "idle" ? (
              <Icon
                name={state.status === "saved" ? "CheckCircle2" : "ShieldAlert"}
                size={16}
                className="shrink-0"
                aria-hidden
              />
            ) : null}
            {state.message}
            {state.timingMs !== undefined ? (
              <span className="font-mono text-xs text-[var(--color-slate-400)]">
                ({(state.timingMs / 1000).toFixed(2)}s server)
              </span>
            ) : null}
          </p>
        </form>

        {/* What the site is serving right now. */}
        <div className="mt-8 rounded-[var(--radius-lg)] border border-[var(--color-slate-100)] bg-white p-6 sm:p-7">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-copper-600)]">
            Currently live
          </h2>
          <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <LiveRow label="Company" value={live.name} />
            <LiveRow label="Phone" value={live.phone.display} />
            <LiveRow label="Email" value={live.email.display} />
            <LiveRow label="Home base" value={`${live.primaryCity}, ${live.regionShort}`} />
            <LiveRow label="Region phrase" value={`the ${live.serviceRegion}`} />
            <LiveRow
              label="Last saved"
              value={
                overrides.updatedAt
                  ? new Date(overrides.updatedAt).toLocaleString()
                  : "Never — showing defaults"
              }
            />
          </dl>

          <p className="mt-5 border-t border-[var(--color-slate-100)] pt-4 text-sm text-[var(--color-slate-500)]">
            The header and footer around this page are the real site chrome — if
            the logo above says {live.name}, so does every page.
          </p>
        </div>
      </div>
    </div>
  );
}

function OpsField({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label
          htmlFor={id}
          className="font-mono text-xs font-medium uppercase tracking-[0.12em] text-[var(--color-slate-600)]"
        >
          {label}
        </label>
        {hint ? (
          <span className="truncate text-xs text-[var(--color-slate-400)]">
            {hint}
          </span>
        ) : null}
      </div>
      {children}
      {error ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-sm text-[var(--color-danger)]">
          <Icon name="ShieldAlert" size={14} className="shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}

function LiveRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs uppercase tracking-[0.1em] text-[var(--color-slate-400)]">
        {label}
      </dt>
      <dd className="mt-0.5 font-medium text-[var(--color-slate-700)]">
        {value}
      </dd>
    </div>
  );
}
