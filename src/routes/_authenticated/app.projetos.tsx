import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  RefreshCw,
  FileText,
  ExternalLink,
  Instagram,
  Globe,
  ChartColumn,
  Pencil,
  TrendingUp,
} from "lucide-react";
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

export const Route = createFileRoute("/_authenticated/app/projetos")({
  head: () => ({
    meta: [
      { title: "Projetos e Analytics — Synex OS" },
      { name: "description", content: "Sites, projetos e métricas próprias da Synex." },
      { property: "og:title", content: "Projetos e Analytics — Synex OS" },
      { property: "og:description", content: "Sites, projetos e métricas próprias da Synex." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Projects,
});

function lastCheckLabel(iso: string | null | undefined) {
  if (!iso) return "Nunca verificado";
  const when = new Date(iso);
  const mins = Math.max(0, Math.round((Date.now() - when.getTime()) / 60000));
  if (mins < 1) return "agora";
  if (mins < 60) return `há ${mins}min`;
  const hrs = Math.round(mins / 60);
  return `há ${hrs}h`;
}

function Projects() {
  const { me, isOwner, can } = useMe();
  const qc = useQueryClient();
  const canWrite = can("projects.write");
  const canDelete = can("projects.delete");

  const [kindFilter, setKindFilter] = useState<string>("all");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [newOpen, setNewOpen] = useState(false);
  const [docsProject, setDocsProject] = useState<string | null>(null);
  const [analyticsProject, setAnalyticsProject] = useState<any | null>(null);
  const [editingProject, setEditingProject] = useState<any | null>(null);

  const { data: projects = [], isLoading } = useQuery({
    queryKey: ["projects", me?.role],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("projects")
        .select("*, clients(id, name, email, billing_active)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ["projects-invoices", me?.role],
    enabled: isOwner,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select("id, amount, status, paid_at, due_date, created_at, type");
      if (error) throw error;
      return data ?? [];
    },
  });

  const monthOptions = useMemo(() => {
    const list: { key: string; label: string } = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
      const capLabel = label.charAt(0).toUpperCase() + label.slice(1);
      list.push({ key, label: capLabel });
    }
    return list;
  }, []);

  const monthMetrics = useMemo(() => {
    const [yearStr, monthStr] = selectedMonth.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr) - 1;

    const projectsStarted = projects.filter((p: any) => {
      const d = p.contract_date ? new Date(p.contract_date) : new Date(p.created_at);
      return d.getFullYear() === year && d.getMonth() === month;
    });

    const monthPaidInvoices = invoices.filter((inv: any) => {
      if (inv.status !== "paid" || inv.type === "expense") return false;
      const ref = inv.paid_at || inv.due_date || inv.created_at;
      if (!ref) return false;
      const d = new Date(ref);
      return d.getFullYear() === year && d.getMonth() === month;
    });

    const setupsFromNewProjects = projectsStarted.reduce(
      (acc: number, p: any) => acc + (Number(p.setup_price) || 0),
      0
    );
    const invoicesRevenue = monthPaidInvoices.reduce(
      (acc: number, inv: any) => acc + (Number(inv.amount) || 0),
      0
    );

    return {
      projectsCount: projectsStarted.length,
      setupsRevenue: setupsFromNewProjects,
      invoicesRevenue,
      totalRevenue: setupsFromNewProjects + invoicesRevenue,
    };
  }, [projects, invoices, selectedMonth]);

  const filtered = useMemo(() => {
    if (kindFilter === "all") return projects;
    return projects.filter((p: any) => p.kind === kindFilter);
  }, [projects, kindFilter]);

  async function toggleBilling(proj: any, next: boolean) {
    try {
      const { error } = await supabase.from("projects").update({ billing_active: next }).eq("id", proj.id);
      if (error) throw error;
      toast.success(next ? `Cobrança ativada para ${proj.name}` : `Cobrança desativada para ${proj.name}`);
      qc.invalidateQueries({ queryKey: ["projects"] });
    } catch (e: any) {
      toast.error(e.message || "Erro ao alterar cobrança");
    }
  }

  async function triggerUptime(id: string) {
    try {
      const res = await checkUptimeNow({ data: { projectId: id } });
      toast.success(res.ok ? "Uptime OK (status 200)" : `Uptime alertou: ${res.reason}`);
      qc.invalidateQueries({ queryKey: ["projects"] });
    } catch (e: any) {
      toast.error(e.message || "Falha ao checar uptime");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <PageTitle subtitle="Gerenciamento de sites, perfis e relatórios por cliente">
            Projetos & Sites
          </PageTitle>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <Button onClick={() => setNewOpen(true)} className="gap-2">
              <Plus className="h-4 w-4" /> Novo projeto
            </Button>
          )}
        </div>
      </div>

      {isOwner && (
        <div className="rounded-xl border border-primary/20 bg-card/60 p-4 backdrop-blur-sm sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Desempenho por Mês</h3>
                <p className="text-xs text-muted-foreground">Projetos iniciados e faturamento consolidado</p>
              </div>
            </div>
            <div className="w-full sm:w-56">
              <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                <SelectTrigger className="h-9 bg-field text-xs">
                  <SelectValue placeholder="Selecione o mês" />
                </SelectTrigger>
                <SelectContent className="bg-popover text-popover-foreground">
                  {monthOptions.map((opt) => (
                    <SelectItem key={opt.key} value={opt.key} className="text-xs">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-surface/50 p-3">
              <span className="text-xs text-muted-foreground">Novos contratos</span>
              <p className="mt-1 text-xl font-bold text-foreground">{monthMetrics.projectsCount}</p>
              <span className="text-[11px] text-muted-foreground">iniciados no mês</span>
            </div>
            <div className="rounded-lg border border-border/60 bg-surface/50 p-3">
              <span className="text-xs text-muted-foreground">Setups do mês</span>
              <p className="mt-1 text-xl font-bold text-emerald-400">{brl(monthMetrics.setupsRevenue)}</p>
              <span className="text-[11px] text-muted-foreground">taxas de criação</span>
            </div>
            <div className="rounded-lg border border-border/60 bg-surface/50 p-3">
              <span className="text-xs text-muted-foreground">Faturas e avulsos pagos</span>
              <p className="mt-1 text-xl font-bold text-primary">{brl(monthMetrics.invoicesRevenue)}</p>
              <span className="text-[11px] text-muted-foreground">recebidos no período</span>
            </div>
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <span className="text-xs font-medium text-primary">Rendimento total do mês</span>
              <p className="mt-1 text-xl font-bold text-foreground">{brl(monthMetrics.totalRevenue)}</p>
              <span className="text-[11px] text-muted-foreground">setups + faturas pagas</span>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Filtrar:</span>
        <Button
          size="sm"
          variant={kindFilter === "all" ? "default" : "outline"}
          onClick={() => setKindFilter("all")}
        >
          Todos ({projects.length})
        </Button>
        <Button
          size="sm"
          variant={kindFilter === "site" ? "default" : "outline"}
          onClick={() => setKindFilter("site")}
        >
          Sites
        </Button>
        <Button
          size="sm"
          variant={kindFilter === "instagram" ? "default" : "outline"}
          onClick={() => setKindFilter("instagram")}
        >
          Instagram
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface text-xs font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Projeto</th>
                <th className="p-3">Cliente</th>
                <th className="p-3">Tipo</th>
                <th className="p-3">Uptime</th>
                <th className="p-3">Cobrança</th>
                <th className="p-3">Setup / Mensal</th>
                <th className="p-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    Carregando projetos...
                  </td>
                </tr>
              )}
              {!isLoading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    Nenhum projeto encontrado.
                  </td>
                </tr>
              )}
              {filtered.map((p: any) => {
                const fee = monthlyFee(p.contract_date);
                return (
                  <tr key={p.id} className="hover:bg-surface/50">
                    <td className="p-3">
                      <div className="font-medium text-foreground">{p.name}</div>
                      {p.url && (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          {p.url.replace(/^https?:\/\//, "")}
                        </a>
                      )}
                    </td>
                    <td className="p-3 text-muted-foreground">{p.clients?.name ?? "—"}</td>
                    <td className="p-3">
                      <Badge variant="outline" className="gap-1 capitalize">
                        {p.kind === "site" ? (
                          <Globe className="h-3 w-3 text-primary" />
                        ) : (
                          <Instagram className="h-3 w-3 text-amber-400" />
                        )}
                        {p.kind}
                      </Badge>
                    </td>
                    <td className="p-3">
                      {p.kind === "site" && p.url ? (
                        <div className="flex items-center gap-2">
                          <UptimeLight status={p.uptime_status} />
                          <span className="text-xs capitalize text-muted-foreground">
                            {p.uptime_status === "up" ? "Online" : p.uptime_status === "down" ? "Fora" : "Pendente"}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            ({lastCheckLabel(p.last_uptime_check)})
                          </span>
                          {canWrite && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6"
                              title="Checar uptime agora"
                              onClick={() => triggerUptime(p.id)}
                            >
                              <RefreshCw className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-3">
                      {canWrite ? (
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={Boolean(p.billing_active)}
                            onCheckedChange={(val) => toggleBilling(p, val)}
                          />
                          <span
                            className={`text-xs font-medium ${
                              p.billing_active ? "text-emerald-400" : "text-muted-foreground"
                            }`}
                          >
                            {p.billing_active ? "Ativa" : "Desligada"}
                          </span>
                        </div>
                      ) : (
                        <Badge variant={p.billing_active ? "default" : "secondary"}>
                          {p.billing_active ? "Ativa" : "Desligada"}
                        </Badge>
                      )}
                    </td>
                    <td className="p-3 text-xs">
                      <div>Setup: {brl(p.setup_price ?? 0)}</div>
                      <div className="text-muted-foreground">Mensal: {brl(fee)}/mês</div>
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {p.kind === "site" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setAnalyticsProject(p)}
                            className="gap-1 text-xs"
                            title="Métricas próprias da Synex"
                          >
                            <ChartColumn className="h-3.5 w-3.5" /> Métricas
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDocsProject(p.id)}
                          className="gap-1 text-xs"
                        >
                          <FileText className="h-3.5 w-3.5" /> Docs
                        </Button>
                        {canWrite && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingProject(p)}
                            className="gap-1 text-xs"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Editar
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} />
      {editingProject && (
        <EditProjectDialog
          project={editingProject}
          onClose={() => setEditingProject(null)}
          canDelete={canDelete}
        />
      )}
      <DocsDialog
        projectId={docsProject}
        onClose={() => setDocsProject(null)}
        canWrite={canWrite}
        canDelete={canDelete}
      />
      <SiteAnalyticsDialog
        project={analyticsProject}
        onClose={() => setAnalyticsProject(null)}
      />
    </div>
  );
}

function EditProjectDialog({
  project,
  onClose,
  canDelete,
}: {
  project: any;
  onClose: () => void;
  canDelete: boolean;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(project.name ?? "");
  const [url, setUrl] = useState(project.url ?? "");
  const [instagram, setInstagram] = useState(project.instagram_handle ?? "");
  const [setupPrice, setSetupPrice] = useState<number>(Number(project.setup_price) || 0);
  const [contractDate, setContractDate] = useState(project.contract_date ?? "");
  const [billingActive, setBillingActive] = useState(Boolean(project.billing_active));
  const [loading, setLoading] = useState(false);

  async function save() {
    setLoading(true);
    try {
      const { error } = await supabase
        .from("projects")
        .update({
          name,
          url: url || null,
          instagram_handle: instagram || null,
          setup_price: setupPrice,
          contract_date: contractDate || null,
          billing_active: billingActive,
        })
        .eq("id", project.id);
      if (error) throw error;
      toast.success("Projeto atualizado com sucesso");
      qc.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    } catch (e: any) {
      toast.error(e.message || "Erro ao atualizar projeto");
    } finally {
      setLoading(false);
    }
  }

  async function remove() {
    if (!confirm(`Remover projeto "${project.name}"? Essa ação é permanente.`)) return;
    setLoading(true);
    try {
      const { error } = await supabase.from("projects").delete().eq("id", project.id);
      if (error) throw error;
      toast.success("Projeto removido");
      qc.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    } catch (e: any) {
      toast.error(e.message || "Erro ao remover");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>Editar Projeto</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Nome do projeto</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} className="bg-field" />
          </div>
          <div>
            <Label>URL</Label>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} className="bg-field" />
          </div>
          <div>
            <Label>Instagram (@handle)</Label>
            <Input value={instagram} onChange={(e) => setInstagram(e.target.value)} className="bg-field" />
          </div>
          <div>
            <Label>Valor do Setup (R$)</Label>
            <CurrencyInput value={setupPrice} onChange={setSetupPrice} className="bg-field" />
          </div>
          <div>
            <Label>Data de contrato</Label>
            <Input
              type="date"
              value={contractDate}
              onChange={(e) => setContractDate(e.target.value)}
              className="bg-field"
            />
          </div>
          <label className="flex items-center justify-between text-sm">
            Cobrança ativa
            <Switch checked={billingActive} onCheckedChange={setBillingActive} />
          </label>
          <div className="flex gap-2 pt-2">
            <Button className="flex-1" onClick={save} disabled={loading}>
              Salvar alterações
            </Button>
            {canDelete && (
              <Button variant="destructive" onClick={remove} disabled={loading}>
                Excluir
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: clients = [] } = useQuery({
    queryKey: ["clients-all"],
    queryFn: async () => {
      const { data } = await supabase.from("clients").select("id, name").order("name");
      return data ?? [];
    },
  });

  const [f, setF] = useState({
    clientId: "",
    name: "",
    kind: "site",
    url: "",
    instagram: "",
    setupPrice: 0,
    contractDate: new Date().toISOString().slice(0, 10),
    is_ecommerce: false,
  });

  useEffect(() => {
    if (open && clients.length > 0 && !f.clientId) {
      setF((prev) => ({ ...prev, clientId: clients[0].id }));
    }
  }, [open, clients, f.clientId]);

  async function save() {
    if (!f.clientId || !f.name) return toast.error("Cliente e nome são obrigatórios");
    try {
      const { error } = await supabase.from("projects").insert({
        client_id: f.clientId,
        name: f.name,
        kind: f.kind,
        url: f.url || null,
        instagram_handle: f.instagram || null,
        setup_price: Number(f.setupPrice) || 0,
        contract_date: f.contractDate || null,
        is_ecommerce: f.is_ecommerce,
        billing_active: false,
      });
      if (error) throw error;
      toast.success("Projeto criado");
      qc.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    } catch (e: any) {
      toast.error(e.message || "Erro ao criar projeto");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>Novo Projeto</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Cliente</Label>
            <select
              value={f.clientId}
              onChange={(e) => setF({ ...f, clientId: e.target.value })}
              className="w-full rounded-md border border-input bg-field p-2 text-sm"
            >
              {clients.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>Nome do projeto</Label>
            <Input
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder="Ex: Landing Page Synex"
              className="bg-field"
            />
          </div>
          <div>
            <Label>Tipo</Label>
            <select
              value={f.kind}
              onChange={(e) => setF({ ...f, kind: e.target.value })}
              className="w-full rounded-md border border-input bg-field p-2 text-sm"
            >
              <option value="site">Site</option>
              <option value="instagram">Instagram</option>
            </select>
          </div>
          {f.kind === "site" ? (
            <div>
              <Label>URL (com https://)</Label>
              <Input
                value={f.url}
                onChange={(e) => setF({ ...f, url: e.target.value })}
                placeholder="https://exemplo.com.br"
                className="bg-field"
              />
            </div>
          ) : (
            <div>
              <Label>Handle do Instagram</Label>
              <Input
                value={f.instagram}
                onChange={(e) => setF({ ...f, instagram: e.target.value })}
                placeholder="@cliente"
                className="bg-field"
              />
            </div>
          )}
          <div>
            <Label>Valor do Setup (R$)</Label>
            <CurrencyInput
              value={f.setupPrice}
              onChange={(v) => setF({ ...f, setupPrice: v })}
              className="bg-field"
            />
          </div>
          <div>
            <Label>Data do Contrato</Label>
            <Input
              type="date"
              value={f.contractDate}
              onChange={(e) => setF({ ...f, contractDate: e.target.value })}
              className="bg-field"
            />
          </div>
          {f.kind === "site" && (
            <label className="flex items-center justify-between text-sm">
              E-commerce
              <Switch
                checked={f.is_ecommerce}
                onCheckedChange={(v) => setF({ ...f, is_ecommerce: v })}
              />
            </label>
          )}
          <Button className="w-full" onClick={save}>
            Criar projeto
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DocsDialog({
  projectId,
  onClose,
  canWrite,
  canDelete,
}: {
  projectId: string | null;
  onClose: () => void;
  canWrite: boolean;
  canDelete: boolean;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState("relatorio");
  const { data: docs = [] } = useQuery({
    queryKey: ["docs", projectId],
    enabled: !!projectId,
    queryFn: async () =>
      projectId
        ? (
            await supabase
              .from("project_documents")
              .select("*")
              .eq("project_id", projectId)
              .order("created_at", { ascending: false })
          ).data ?? []
        : [],
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>Documentos & Relatórios</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {docs.length === 0 && <p className="text-sm text-muted-foreground">Nenhum documento anexado.</p>}
          <ul className="space-y-2">
            {docs.map((d: any) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
              >
                <div>
                  <p className="font-medium">{d.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {d.kind} · {new Date(d.created_at).toLocaleDateString("pt-BR")}
                  </p>
                </div>
                <div className="flex gap-2">
                  <a href={d.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    <ExternalLink className="h-4 w-4" />
                  </a>
                  {canDelete && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await supabase.from("project_documents").delete().eq("id", d.id);
                        qc.invalidateQueries({ queryKey: ["docs", projectId] });
                      }}
                    >
                      Excluir
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {canWrite && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">Adicionar link</p>
              <Input
                placeholder="Título (ex: Relatório Mensal Junho)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="bg-field"
              />
              <Input
                placeholder="URL (ex: link do Google Drive / Looker)"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="bg-field"
              />
              <Button
                size="sm"
                onClick={async () => {
                  if (!title || !url) return toast.error("Preencha título e URL");
                  await supabase.from("project_documents").insert({ project_id: projectId, title, url, kind });
                  setTitle("");
                  setUrl("");
                  qc.invalidateQueries({ queryKey: ["docs", projectId] });
                  toast.success("Documento adicionado");
                }}
              >
                Salvar
              </Button>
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
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-primary" /> Métricas próprias · {project.name}
          </DialogTitle>
        </DialogHeader>
        <SiteAnalytics projectId={project.id} projectName={project.name} />
      </DialogContent>
    </Dialog>
  );
}
