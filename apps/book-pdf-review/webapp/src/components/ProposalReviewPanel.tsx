import { useEffect, useState } from "react";

import type { UseProposalsResult } from "../hooks/useProposals";
import { Button } from "./ui/button";

const statusLabels = {
  draft: "Prête à démarrer",
  editing: "Modifications en cours",
  rebuilding: "Reconstruction du PDF…",
  preview_ready: "Aperçu prêt",
  approved: "Approuvée",
  rejected: "Rejetée",
  conflict: "Conflit à résoudre",
  failed: "Reconstruction échouée",
  published: "Publiée",
} as const;

export interface ProposalReviewPanelProps {
  state: UseProposalsResult;
}

export function ProposalReviewPanel({ state }: ProposalReviewPanelProps) {
  const [title, setTitle] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingAccept, setConfirmingAccept] = useState(false);
  const [creating, setCreating] = useState(false);
  const proposal = state.selectedProposal;
  const preview = state.preview;
  const displayStatus = preview?.status ?? proposal?.status;
  const canReject = proposal && !["approved", "rejected", "published"].includes(displayStatus ?? proposal.status);
  const canRegenerate = proposal && preview && ["preview_ready", "rejected", "failed", "conflict"].includes(displayStatus ?? proposal.status);
  const canAccept = Boolean(
    proposal
    && preview
    && displayStatus === "preview_ready"
    && !preview.stale
    && preview.artifacts,
  );
  const canRetryPublication = Boolean(proposal && preview?.artifacts && displayStatus === "approved" && !preview.stale);
  const acceptanceSignature = `${proposal?.id ?? ""}:${preview?.revision ?? 0}:${preview?.diffSha256 ?? ""}`;
  const workspaceUnavailable = state.error?.includes("workspace evidence is not available") ?? false;
  const visibleError = workspaceUnavailable
    ? "Cette ancienne proposition n’a plus d’espace de travail. Créez une nouvelle proposition pour continuer."
    : state.error;

  useEffect(() => setConfirmingAccept(false), [acceptanceSignature]);

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "L’action a échoué.");
    }
  }

  return (
    <section aria-label="Proposition Copilot" className="border-b border-border/60 bg-muted/10 p-3">
      <div className="flex items-center gap-2">
        <label htmlFor="proposal-select" className="text-[11px] font-medium text-muted-foreground">Proposition</label>
        <select
          id="proposal-select"
          value={proposal?.id ?? ""}
          onChange={(event) => state.select(event.target.value)}
          disabled={!state.proposals.length || state.acting}
          className="min-w-0 flex-1 truncate rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
        >
          {!state.proposals.length ? <option value="">Aucune proposition</option> : null}
          {state.proposals.map((item) => (
            <option key={item.id} value={item.id}>{item.title} · r{item.revision}</option>
          ))}
        </select>
        {proposal && !creating ? (
          <Button size="xs" variant="outline" disabled={state.acting} onClick={() => setCreating(true)}>
            Nouvelle proposition
          </Button>
        ) : null}
      </div>

      {!proposal || creating ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await state.create(title);
              setTitle("");
              setCreating(false);
            });
          }}
        >
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Nom de la correction"
            aria-label="Nom de la nouvelle proposition"
            maxLength={240}
            className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
          />
          {proposal ? <Button type="button" variant="outline" size="xs" disabled={state.acting} onClick={() => { setCreating(false); setTitle(""); }}>Annuler</Button> : null}
          <Button type="submit" size="xs" disabled={state.acting || !title.trim()}>Créer</Button>
        </form>
      ) : (
        <div className="mt-2 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="font-medium text-foreground">
              {preview?.stale ? "Aperçu périmé" : statusLabels[displayStatus ?? proposal.status]}
            </p>
            <span className="font-mono text-[10px] text-muted-foreground">r{preview?.revision ?? proposal.revision} · {proposal.baseCommit.slice(0, 10)}</span>
          </div>

          {preview?.stale ? (
            <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-700 dark:text-amber-300">
              Cet aperçu est périmé. Le nouveau diff est en cours de vérification.
            </p>
          ) : null}
          {displayStatus === "rebuilding" ? (
            <div aria-label="Reconstruction en cours" className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
            </div>
          ) : null}
          {preview?.problem ? <p role="alert" className="text-destructive">{preview.problem.message}</p> : null}
          {displayStatus === "approved" && !proposal.publication ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-700 dark:text-amber-300">
              L’acceptation est conservée, mais aucun commit publié n’est encore enregistré. La publication peut être réessayée sans créer un commit divergent.
            </p>
          ) : null}
          {preview?.rejectionReason ? <p className="text-muted-foreground">Motif : {preview.rejectionReason}</p> : null}

          {preview?.changedFiles.length ? (
            <div>
              <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {preview.changedFiles.length} fichier{preview.changedFiles.length > 1 ? "s" : ""} modifié{preview.changedFiles.length > 1 ? "s" : ""}
              </p>
              <ul className="space-y-0.5" aria-label="Fichiers modifiés">
                {preview.changedFiles.map((file) => <li key={file} className="truncate font-mono text-[10px]" title={file}>{file}</li>)}
              </ul>
            </div>
          ) : null}

          {preview?.diff ? (
            <details open>
              <summary className="cursor-pointer text-[11px] font-medium">Voir le diff</summary>
              <pre aria-label="Diff de la proposition" className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 font-mono text-[10px] leading-relaxed">{preview.diff}</pre>
            </details>
          ) : proposal.revision > 0 && !preview?.stale ? (
            <p className="text-muted-foreground">Le diff sera disponible dès que la modification aura été vérifiée.</p>
          ) : null}

          {proposal.publication ? (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2 text-[11px]">
              <p className="font-medium text-emerald-700 dark:text-emerald-300">Publication enregistrée</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {proposal.publication.commitUrl ? <a className="underline" href={proposal.publication.commitUrl} target="_blank" rel="noreferrer">Voir le commit</a> : null}
                {proposal.publication.branchUrl ? <a className="underline" href={proposal.publication.branchUrl} target="_blank" rel="noreferrer">Voir la branche</a> : null}
              </div>
            </div>
          ) : null}

          {confirmingAccept && canAccept ? (
            <div role="alertdialog" aria-label="Confirmer la publication" className="rounded-md border border-primary/40 bg-primary/5 p-2">
              <p>Publier exactement la révision <strong>r{preview!.revision}</strong> vers <code className="font-mono text-[10px]">{proposal.branch}</code> ?</p>
              <p className="mt-1 text-[10px] text-muted-foreground">Cette action créera un commit. Elle ne fusionnera rien dans main.</p>
              <div className="mt-2 flex justify-end gap-2">
                <Button variant="outline" size="xs" disabled={state.acting} onClick={() => setConfirmingAccept(false)}>Annuler</Button>
                <Button variant="success" size="xs" disabled={state.acting} onClick={() => void run(async () => { await state.accept(); setConfirmingAccept(false); })}>
                  {state.acting ? "Publication…" : "Confirmer Accept"}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {canReject ? (
              <Button variant="outline" size="xs" disabled={state.acting} onClick={() => void run(() => state.reject("Rejetée depuis PDF Review."))}>
                Reject
              </Button>
            ) : null}
            {canRegenerate ? (
              <Button size="xs" disabled={state.acting} onClick={() => void run(state.regenerate)}>
                Regenerate
              </Button>
            ) : null}
            {canAccept && !confirmingAccept ? (
              <Button variant="success" size="xs" disabled={state.acting} onClick={() => setConfirmingAccept(true)}>
                Accept
              </Button>
            ) : null}
            {canRetryPublication ? (
              <Button variant="success" size="xs" disabled={state.acting} onClick={() => void run(state.accept)}>
                {state.acting ? "Publication…" : "Réessayer la publication"}
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {state.loading ? <p role="status" className="mt-2 text-[10px] text-muted-foreground">Chargement des propositions…</p> : null}
      {visibleError || actionError ? <p role="alert" className="mt-2 text-[10px] text-destructive">{actionError ?? visibleError}</p> : null}
    </section>
  );
}
