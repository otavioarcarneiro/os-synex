import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, FileText, ExternalLink, Instagram, Globe, ChartColumn, Pencil, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { checkUptimeNow } from "@/lib/admin.functions";
import { brl, monthlyFee } from "@/lib/pricing";
import { PageTitle, UptimeLight } from "@/components/synex/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SiteAnalytics } from "@/components/synex/site-analytics";

export const Route = createFileRoute("/_authenticated/app/projetos")({ head: () => ({ meta: [{ title: "Projetos e Analytics — Synex OS" }, { name: "description", content: "Sites, projetos e métricas próprias da Synex." }, { property: "og:title", content: "Projetos e Analytics — Synex OS" }, { property: "og:description", content: "Sites, projetos e métricas próprias da Synex." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }), component: Projects });

function lastCheckLabel(iso: string | null | undefined) {
  if (!iso) return "Nunca verificado";
  const when = new Date(iso);
  const mins = Math.max(0, Math.round((Date.now() - when.getTime()) / 60000));
  const rel = mins < 1 ? "agora" : mins < 60 ? `há ${mins} min` : mins < 1440 ? `há ${Math.floor(mins / 60)} h` : `há ${Math.floor(mins / 1440)} d`;
  return `Última checagem: ${when.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} (${rel})`;
}

// Chave "YYYY-MM" no fuso de Brasília para comparar com o mês selecionado.
function monthKeyOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = String(value);
  const date = raw.length <= 10 ? new Date(`${raw}T12:00:00`) : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function Projects() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const canWrite = me?.primaryRole === "owner" || (me?.primaryRole === "admin" && me.department === "execucao");
  const isOwner = me?.primaryRole === "owner";
  const [newOpen, setNewOpen] = useState(false);
  const [editFor, setEditFor] = useState<string | null>(null);
  const [docsFor, setDocsFor] = useState<string | null>(null);
  const [analyticsFor, setAnalyticsFor] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  const { data: projects = [] } = useQuery({
    queryKey: ["projects"],
    refetchInterval: 60000,
    queryFn: async () => (await supabase.from("projects").select("*, client:profiles!projects_client_id_fkey(full_name, email)").order("project_number", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false })).data ?? [],
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ["projects-invoices"],
    enabled: isOwner,
    queryFn: async () =>
      (await supabase.from("invoices").select("id,amount,status,paid_at,due_date,created_at,type")).data ?? [],
  });

  const monthOptions = useMemo(() => {
    const list: { key: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
      list.push({ key, label: label.charAt(0).toUpperCase() + label.slice(1) });
    }
    return list;
  }, []);

  const monthMetrics = useMemo(() => {
    const started = projects.filter((p: any) => monthKeyOf(p.contract_start ?? p.created_at) === selectedMonth);
    const paid = invoices.filter(
      (inv: any) => inv.status === "paid" && inv.type !== "expense" && monthKeyOf(inv.paid_at ?? inv.due_date ?? inv.created_at) === selectedMonth,
    );
    const setups = started.reduce((sum: number, p: any) => sum + Number(p.setup_price ?? 0), 0);
    const faturas = paid.reduce((sum: number, inv: any) => sum + Number(inv.amount ?? 0), 0);
    return { started: started.length, setups, faturas, total: setups + faturas };
  }, [projects, invoices, selectedMonth]);

  async function check(id?: string) {
    setChecking(true);
    try { await checkUptimeNow({ data: { projectId: id } }); qc.invalidateQueries({ queryKey: ["projects"] }); toast.success("Verificação concluída"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Erro"); } finally { setChecking(false); }
  }

  const lastOverall = projects.filter((p: any) => p.kind === "site" && p.uptime_checked_at).map((p: any) => p.uptime_checked_at as string).sort().at(-1);

  return (
    <div>
      <PageTitle title="Projetos & Sites" subtitle="Cada cliente pode ter vários sites e perfis de Instagram."
        action={<div className="flex gap-2">
          <Button variant="secondary" onClick={() => check()} disabled={checking}><RefreshCw className={checking ? "h-4 w-4 animate-spin" : "h-4 w-4"} /> Verificar uptime</Button>
          {canWrite && <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> Novo projeto</Button>}
        </div>} />
      <p className="mb-3 text-xs text-muted-foreground">{lastOverall ? `Última checagem automática dos sites: ${new Date(lastOverall).toLocaleString("pt-BR")}` : "Nenhum site verificado ainda."}</p>

      {isOwner && (
        <div className="mb-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold">Desempenho por mês</h2>
                <p className="text-xs text-muted-foreground">Projetos iniciados e faturamento do período</p>
              </div>
            </div>
            <div className="w-full sm:w-60">
              <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                <SelectTrigger className="h-9 bg-field text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {monthOptions.map((opt) => <SelectItem key={opt.key} value={opt.key} className="text-xs">{opt.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-surface/40 p-3">
              <p className="text-xs text-muted-foreground">Novos contratos</p>
              <p className="mt-1 font-mono text-xl font-semibold">{monthMetrics.started}</p>
              <p className="text-[11px] text-muted-foreground">iniciados no mês</p>
            </div>
            <div className="rounded-lg border border-border bg-surface/40 p-3">
              <p className="text-xs text-muted-foreground">Setups do mês</p>
              <p className="mt-1 font-mono text-xl font-semibold text-success">{brl(monthMetrics.setups)}</p>
              <p className="text-[11px] text-muted-foreground">taxas de criação</p>
            </div>
            <div className="rounded-lg border border-border bg-surface/40 p-3">
              <p className="text-xs text-muted-foreground">Faturas e avulsos pagos</p>
              <p className="mt-1 font-mono text-xl font-semibold text-primary">{brl(monthMetrics.faturas)}</p>
              <p className="text-[11px] text-muted-foreground">recebidos no período</p>
            </div>
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <p className="text-xs font-medium text-primary">Rendimento total do mês</p>
              <p className="mt-1 font-mono text-xl font-semibold">{brl(monthMetrics.total)}</p>
              <p className="text-[11px] text-muted-foreground">setups + faturas pagas</p>
            </div>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr className="border-b border-border"><th className="p-4">Projeto</th><th className="p-4">Cliente</th><th className="p-4">Status</th><th className="p-4">Mensalidade</th><th className="p-4">Cobrança</th><th className="p-4" /></tr>
          </thead>
          <tbody>
            {projects.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Nenhum projeto cadastrado.</td></tr>}
            {projects.map((p: any) => (
              <tr key={p.id} className="border-b border-border last:border-0">
                <td className="p-4">
                  <p className="flex items-center gap-2 font-medium">{p.kind === "site" ? <Globe className="h-4 w-4 text-primary" /> : <Instagram className="h-4 w-4 text-primary" />}{p.project_number ? `#${p.project_number} · ` : ""}{p.name}</p>
                  {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">{p.url}<ExternalLink className="h-3 w-3" /></a>}
                  {p.instagram_handle && <p className="text-xs text-muted-foreground">@{p.instagram_handle}</p>}
                </td>
                <td className="p-4"><p>{p.client?.full_name || "—"}</p><p className="text-xs text-muted-foreground">{p.client?.email}</p></td>
                <td className="p-4">{p.kind === "site" ? <UptimeLight status={p.uptime_status} /> : <Badge variant="outline">Instagram</Badge>}
                  {p.kind === "site" && <p className="text-xs text-muted-foreground">{lastCheckLabel(p.uptime_checked_at)}</p>}
                </td>
                <td className="p-4 font-mono">{brl(monthlyFee(p.contract_start))}<p className="text-xs text-muted-foreground">Setup {brl(Number(p.setup_price))}</p></td>
                <td className="p-4">
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={p.billing_enabled}
                      disabled={!isOwner}
                      onCheckedChange={async (v) => {
                        const { error } = await supabase.from("projects").update({ billing_enabled: v }).eq("id", p.id);
                        if (error) toast.error(error.message);
                        else {
                          toast.success(`Cobrança ${v ? "ligada" : "desligada"} para ${p.name}`);
                          qc.invalidateQueries({ queryKey: ["projects"] });
                        }
                      }}
                    />
                    <span className="text-xs text-muted-foreground">{p.billing_enabled ? "Ligada" : "Desligada"}</span>
                  </div>
                </td>
                <td className="p-4 text-right">
                  <div className="flex justify-end gap-1">
                    {p.kind === "site" && (
                      <Button size="sm" variant="ghost" onClick={() => setAnalyticsFor(p.id)} title="Métricas próprias do site">
                        <ChartColumn className="h-4 w-4" />
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setDocsFor(p.id)} title="Documentos e relatórios"><FileText className="h-4 w-4" /></Button>
                    {canWrite && <Button size="sm" variant="ghost" onClick={() => setEditFor(p.id)} title="Editar projeto"><Pencil className="h-4 w-4" /></Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <NewProjectDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(id) => check(id)} />
      {editFor && <EditProjectDialog project={projects.find((p: any) => p.id === editFor)} onClose={() => setEditFor(null)} isOwner={isOwner} />}
      {docsFor && <DocsDialog projectId={docsFor} onClose={() => setDocsFor(null)} canWrite={canWrite} canDelete={isOwner} />}
      {analyticsFor && (
        <SiteAnalyticsDialog
          project={projects.find((p: any) => p.id === analyticsFor)}
          onClose={() => setAnalyticsFor(null)}
        />
      )}
    </div>
  );
}

function EditProjectDialog({ project, onClose, isOwner }: { project: any | null; onClose: () => void; isOwner: boolean }) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState<{ id: string; full_name: string | null; email: string | null }[]>([]);
  const [f, setF] = useState({
    client_id: "", name: "", kind: "site", url: "", instagram_handle: "",
    publish_status: "em_desenvolvimento", setup_price: 0, contract_start: "",
    billing_enabled: false, is_ecommerce: false, google_drive_url: "",
  });

  useEffect(() => {
    if (!project) return;
    setF({
      client_id: project.client_id ?? "",
      name: project.name ?? "",
      kind: project.kind ?? "site",
      url: project.url ?? "",
      instagram_handle: project.instagram_handle ?? "",
      publish_status: project.publish_status ?? "em_desenvolvimento",
      setup_price: Number(project.setup_price ?? 0),
      contract_start: project.contract_start ?? "",
      billing_enabled: !!project.billing_enabled,
      is_ecommerce: !!project.is_ecommerce,
      google_drive_url: project.google_drive_url ?? "",
    });
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    let active = true;
    async function loadClients() {
      const { data: roles } = await supabase.from("user_roles").select("user_id").in("role", ["client", "owner"]);
      const ids = (roles ?? []).map((x) => x.user_id);
      if (!ids.length) return;
      const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", ids).neq("status", "deleted");
      if (active) setClients(data ?? []);
    }
    loadClients();
    return () => { active = false; };
  }, [project?.id]);

  async function save() {
    if (!project) return;
    if (!f.client_id || f.name.trim().length < 2) return toast.error("Selecione o cliente e informe um nome válido.");
    const setupPrice = Number(f.setup_price);
    if (!Number.isFinite(setupPrice) || setupPrice < 0) return toast.error("Informe um valor de setup válido.");
    if (!f.contract_start) return toast.error("Informe o início do contrato.");

    if (f.url.trim()) {
      try {
        const parsed = new URL(f.url.trim());
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
      } catch { return toast.error("Informe uma URL válida começando com https://"); }
    }

    if (f.google_drive_url.trim()) {
      try {
        const parsed = new URL(f.google_drive_url.trim());
        if (parsed.protocol !== "https:") throw new Error();
      } catch { return toast.error("O link do Google Drive deve ser uma URL HTTPS válida."); }
    }

    setSaving(true);
    const updates = {
      client_id: f.client_id,
      name: f.name.trim(),
      kind: f.kind,
      url: f.url.trim() || null,
      instagram_handle: f.instagram_handle.trim().replace(/^@+/, "") || null,
      publish_status: f.publish_status.trim() || "em_desenvolvimento",
      setup_price: setupPrice,
      contract_start: f.contract_start,
      is_ecommerce: f.kind === "site" && f.is_ecommerce,
      google_drive_url: f.google_drive_url.trim() || null,
      ...(isOwner ? { billing_enabled: f.billing_enabled } : {}),
    };

    const { error } = await supabase.from("projects").update(updates).eq("id", project.id);
    setSaving(false);
    if (error) return toast.error(error.message);

    toast.success("Projeto atualizado");
    qc.invalidateQueries({ queryKey: ["projects"] });
    onClose();
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card">
        <DialogHeader><DialogTitle>Editar projeto</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Cliente</Label>
            <Select value={f.client_id} onValueChange={(v) => setF({ ...f, client_id: v })}>
              <SelectTrigger className="bg-field"><SelectValue placeholder="Selecione o cliente" /></SelectTrigger>
              <SelectContent>{clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.full_name || c.email}</SelectItem>)}</SelectContent>
            </Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Nome</Label><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="bg-field" maxLength={120} /></div>
            <div className="space-y-1"><Label>Tipo</Label>
              <Select value={f.kind} onValueChange={(v) => setF({ ...f, kind: v })}>
                <SelectTrigger className="bg-field"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="site">Site</SelectItem><SelectItem value="instagram">Instagram</SelectItem></SelectContent>
              </Select></div>
          </div>
          <div className="space-y-1"><Label>URL oficial</Label><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" className="bg-field" /></div>
          <div className="space-y-1"><Label>Perfil do Instagram</Label><Input value={f.instagram_handle} onChange={(e) => setF({ ...f, instagram_handle: e.target.value })} placeholder="@perfil" className="bg-field" /></div>
          <div className="space-y-1"><Label>Status de publicação</Label><Input value={f.publish_status} onChange={(e) => setF({ ...f, publish_status: e.target.value })} placeholder="em_desenvolvimento" className="bg-field" /></div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Setup (R$)</Label><CurrencyInput value={f.setup_price} onChange={(v) => setF({ ...f, setup_price: v })} className="bg-field" /></div>
            <div className="space-y-1"><Label>Início do contrato</Label><Input type="date" value={f.contract_start} onChange={(e) => setF({ ...f, contract_start: e.target.value })} className="bg-field" /></div>
          </div>

          <div className="space-y-1">
            <Label>Link da pasta Google Drive (opcional)</Label>
            <Input value={f.google_drive_url} onChange={(e) => setF({ ...f, google_drive_url: e.target.value })} placeholder="https://drive.google.com/..." className="bg-field" />
            <p className="text-xs text-muted-foreground">Deixe vazio para remover o link salvo.</p>
          </div>

          <label className="flex items-center justify-between text-sm">E-commerce<Switch checked={f.is_ecommerce} onCheckedChange={(v) => setF({ ...f, is_ecommerce: v })} disabled={f.kind !== "site"} /></label>
          {isOwner && <label className="flex items-center justify-between text-sm">Cobrança de mensalidade ligada<Switch checked={f.billing_enabled} onCheckedChange={(v) => setF({ ...f, billing_enabled: v })} /></label>}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewProjectDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ client_id: "", name: "", kind: "site", url: "", instagram_handle: "", setup_price: 0, contract_start: new Date().toISOString().slice(0, 10), is_ecommerce: false });
  const { data: clients = [] } = useQuery({
    queryKey: ["clients"], enabled: open,
    queryFn: async () => {
      const { data: r } = await supabase.from("user_roles").select("user_id").in("role", ["client", "owner"]);
      const ids = (r ?? []).map((x) => x.user_id);
      if (!ids.length) return [];
      return (await supabase.from("profiles").select("id, full_name, email").in("id", ids).neq("status", "deleted")).data ?? [];
    },
  });
  async function save() {
    if (!f.client_id || f.name.trim().length < 2) return toast.error("Selecione o cliente e informe o nome.");
    if (f.kind === "site" && f.url && !/^https?:\/\//.test(f.url)) return toast.error("A URL deve começar com https://");
    const { error, data: created } = await supabase.from("projects").insert({
      client_id: f.client_id, name: f.name.trim(), kind: f.kind, url: f.url || null, instagram_handle: f.instagram_handle.replace("@", "") || null,
      setup_price: Number(f.setup_price) || 0, contract_start: f.contract_start, is_ecommerce: f.kind === "site" && f.is_ecommerce,
    }).select("id").single();
    if (error) return toast.error(error.message);
    toast.success("Projeto criado (cobrança desligada por padrão)");
    qc.invalidateQueries({ queryKey: ["projects"] });
    onOpenChange(false);
    if (created && f.kind === "site") onCreated(created.id);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card">
        <DialogHeader><DialogTitle>Novo projeto</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Cliente</Label>
            <Select value={f.client_id} onValueChange={(v) => setF({ ...f, client_id: v })}>
              <SelectTrigger className="bg-field"><SelectValue placeholder={clients.length ? "Selecione" : "Cadastre um cliente na Área Restrita"} /></SelectTrigger>
              <SelectContent>{clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.full_name || c.email}</SelectItem>)}</SelectContent>
            </Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Nome</Label><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="bg-field" maxLength={120} /></div>
            <div className="space-y-1"><Label>Tipo</Label>
              <Select value={f.kind} onValueChange={(v) => setF({ ...f, kind: v })}>
                <SelectTrigger className="bg-field"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="site">Site</SelectItem><SelectItem value="instagram">Instagram</SelectItem></SelectContent>
              </Select></div>
          </div>
          {f.kind === "site"
            ? <div className="space-y-1"><Label>URL oficial</Label><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" className="bg-field" /></div>
            : <div className="space-y-1"><Label>Perfil do Instagram</Label><Input value={f.instagram_handle} onChange={(e) => setF({ ...f, instagram_handle: e.target.value })} placeholder="@perfil" className="bg-field" /></div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Setup (R$)</Label><CurrencyInput value={f.setup_price} onChange={(v) => setF({ ...f, setup_price: v })} className="bg-field" /></div>
            <div className="space-y-1"><Label>Início do contrato</Label><Input type="date" value={f.contract_start} onChange={(e) => setF({ ...f, contract_start: e.target.value })} className="bg-field" /></div>
          </div>
          <p className="text-xs text-muted-foreground">Mensalidade calculada: <span className="font-mono">{brl(monthlyFee(f.contract_start))}</span></p>
          {f.kind === "site" && <label className="flex items-center justify-between text-sm">E-commerce<Switch checked={f.is_ecommerce} onCheckedChange={(v) => setF({ ...f, is_ecommerce: v })} /></label>}
          <Button className="w-full" onClick={save}>Criar projeto</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DocsDialog({ projectId, onClose, canWrite, canDelete }: { projectId: string | null; onClose: () => void; canWrite: boolean; canDelete: boolean }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(""); const [url, setUrl] = useState(""); const [kind, setKind] = useState("relatorio");
  const { data: docs = [] } = useQuery({
    queryKey: ["docs", projectId], enabled: !!projectId,
    queryFn: async () => projectId ? (await supabase.from("project_documents").select("*").eq("project_id", projectId).order("created_at", { ascending: false })).data ?? [] : [],
  });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card">
        <DialogHeader><DialogTitle>Documentos & Relatórios</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {docs.length === 0 && <p className="text-sm text-muted-foreground">Nenhum documento anexado.</p>}
          <ul className="space-y-2">{docs.map((d: any) => (
            <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
              <div><p className="font-medium">{d.title}</p><p className="text-xs text-muted-foreground">{d.kind} · {new Date(d.created_at).toLocaleDateString("pt-BR")}</p></div>
              <div className="flex gap-2">
                <a href={d.url} target="_blank" rel="noreferrer" className="text-primary hover:underline"><ExternalLink className="h-4 w-4" /></a>
                {canDelete && <Button size="sm" variant="ghost" onClick={async () => { await supabase.from("project_documents").delete().eq("id", d.id); qc.invalidateQueries({ queryKey: ["docs", projectId] }); }}>Excluir</Button>}
              </div>
            </li>
          ))}</ul>
          {canWrite && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">Adicionar link</p>
              <Input placeholder="Título (ex: Relatório Mensal Junho)" value={title} onChange={(e) => setTitle(e.target.value)} className="bg-field" />
              <Input placeholder="URL (ex: link do Google Drive / Looker)" value={url} onChange={(e) => setUrl(e.target.value)} className="bg-field" />
              <Button size="sm" onClick={async () => {
                if (!title || !url) return toast.error("Preencha título e URL");
                if (!projectId) return toast.error("Selecione um projeto antes de adicionar o link.");
                await supabase.from("project_documents").insert({ project_id: projectId, title, url, kind });
                setTitle(""); setUrl(""); qc.invalidateQueries({ queryKey: ["docs", projectId] }); toast.success("Documento adicionado");
              }}>Salvar</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SiteAnalyticsDialog({ project, onClose }: { project: any | null; onClose: () => void }) {
  if (!project) return null;
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto bg-card sm:max-w-4xl">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Globe className="h-4 w-4 text-primary" /> Métricas próprias · {project.name}</DialogTitle></DialogHeader>
        <SiteAnalytics project={project} />
      </DialogContent>
    </Dialog>
  );
}
