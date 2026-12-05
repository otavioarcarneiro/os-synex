import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownRight,
  ArrowUpRight,
  Filter,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { brl, monthlyFee } from "@/lib/pricing";
import { buildClientRows, type ClientRow } from "@/lib/finance-clients";
import { generateMonthInvoices, sendSelectedClientInvoices } from "@/lib/billing.functions";
import { PageTitle, Panel, StatCard } from "@/components/synex/ui-bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/app/financeiro")({
  head: () => ({
    meta: [
      { title: "Financeiro — Synex OS" },
      { name: "description", content: "Faturamento, cobrança e recebimentos da Synex." },
      { property: "og:title", content: "Financeiro — Synex OS" },
      { property: "og:description", content: "Faturamento, cobrança e recebimentos da Synex." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Financeiro,
});

interface InvoiceItem {
  id: string;
  project_id: string | null;
  amount: number;
  status: string;
  due_date: string | null;
  paid_at: string | null;
  notes: string | null;
  created_at: string;
  description: string | null;
  type: string | null;
}

interface ProjectItem {
  id: string;
  name: string;
  kind: string;
  client_id: string;
  billing_enabled: boolean;
  contract_start: string;
  setup_price: number | null;
}

interface ClientProfile {
  id: string;
  full_name: string | null;
  email: string | null;
}

function Financeiro() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const isOwner = me?.primaryRole === "owner";

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [balanceDialogOpen, setBalanceDialogOpen] = useState(false);

  // Filtros do Extrato
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");

  const [sendingClient, setSendingClient] = useState<string | null>(null);
  const [selectedProjects, setSelectedProjects] = useState<Record<string, string[]>>({});

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const {
    data,
    isError: financeIsError,
    error: financeError,
  } = useQuery({
    queryKey: ["finance"],
    queryFn: async () => {
      const [invRes, projRes, settRes, clientRes] = await Promise.all([
        supabase
          .from("invoices")
          .select("id,project_id,amount,status,due_date,paid_at,notes,created_at,description,type" as any)
          .order("created_at", { ascending: false }),
        supabase
          .from("projects")
          .select("id,name,kind,client_id,billing_enabled,contract_start,setup_price"),
        supabase
          .from("system_settings")
          .select("billing_enabled, finance_adjustment_total, finance_adjustment_mrr, finance_adjustment_balance" as any)
          .eq("id", 1)
          .maybeSingle(),
        supabase.from("user_roles").select("user_id").eq("role", "client"),
      ]);

      if (invRes.error) throw new Error(`Falha ao carregar faturas: ${invRes.error.message}`);
      if (projRes.error) throw new Error(`Falha ao carregar projetos: ${projRes.error.message}`);
      if (settRes.error) {
        console.warn("Aviso ao carregar system_settings:", settRes.error.message);
      }

      const clientIds = (clientRes.data ?? []).map((role) => role.user_id);
      let clientProfiles = { data: [] as ClientProfile[] };
      if (clientIds.length > 0) {
        const res = await supabase
          .from("profiles")
          .select("id,full_name,email")
          .in("id", clientIds)
          .neq("status", "deleted");
        if (res.data) clientProfiles.data = res.data;
      }

      return {
        invoices: (invRes.data ?? []) as InvoiceItem[],
        projects: (projRes.data ?? []) as ProjectItem[],
        settings: (settRes.data ?? {}) as any,
        clients: (clientProfiles.data ?? []) as ClientProfile[],
      };
    },
  });

  const invoices = data?.invoices ?? [];
  const projects = data?.projects ?? [];
  const clients = data?.clients ?? [];

  // Cálculos Automáticos
  const autoMrr = projects
    .filter((project) => project.billing_enabled)
    .reduce((sum, project) => sum + monthlyFee(project.contract_start), 0);
  const mrr = Math.max(0, autoMrr + Number(data?.settings?.finance_adjustment_mrr || 0));

  // Entradas pagas (faturas normais e avulsas pagas + setups de projetos)
  const paidInvoices = invoices
    .filter((invoice) => invoice.status === "paid" && invoice.type !== "expense")
    .reduce((sum, invoice) => sum + Number(invoice.amount), 0);
  const setupsTotal = projects.reduce((sum, project) => sum + Number(project.setup_price || 0), 0);
  const autoReceived = paidInvoices + setupsTotal;
  const received = Math.max(0, autoReceived + Number(data?.settings?.finance_adjustment_total || 0));

  // Saídas / Despesas pagas
  const expensesPaid = invoices
    .filter((invoice) => invoice.status === "paid" && invoice.type === "expense")
    .reduce((sum, invoice) => sum + Number(invoice.amount), 0);

  // Saldo Synex (Líquido: Entradas - Saídas + Ajuste direto)
  const autoBalance = autoReceived - expensesPaid;
  const synexBalance = autoBalance + Number(data?.settings?.finance_adjustment_balance || 0);

  // Faturas em aberto (a receber)
  const open = invoices.filter((invoice) => invoice.status === "pending" && invoice.type !== "expense");

  // Filtragem do extrato
  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      // Filtro de tipo (Entrada / Saída)
      if (typeFilter === "income" && inv.type === "expense") return false;
      if (typeFilter === "expense" && inv.type !== "expense") return false;

      // Filtro de cliente
      if (clientFilter !== "all") {
        const proj = projects.find((p) => p.id === inv.project_id);
        if (!proj || proj.client_id !== clientFilter) {
          return false;
        }
      }

      return true;
    });
  }, [invoices, projects, clientFilter, typeFilter]);

  // Métricas do cliente selecionado (quando filtrado)
  const selectedClientInfo = useMemo(() => {
    if (clientFilter === "all") return null;
    const client = clients.find((c) => c.id === clientFilter);
    if (!client) return null;

    const clientProjects = projects.filter((p) => p.client_id === clientFilter);
    const clientProjectIds = new Set(clientProjects.map((p) => p.id));

    const clientInvoicesPaid = invoices
      .filter((inv) => inv.status === "paid" && inv.type !== "expense" && clientProjectIds.has(inv.project_id || ""))
      .reduce((sum, inv) => sum + Number(inv.amount), 0);

    const clientSetups = clientProjects.reduce((sum, p) => sum + Number(p.setup_price || 0), 0);
    const totalInvested = clientInvoicesPaid + clientSetups;

    return {
      name: client.full_name || client.email || "Cliente",
      email: client.email,
      projectCount: clientProjects.length,
      totalInvested,
    };
  }, [clientFilter, clients, projects, invoices]);

  const rows = useMemo(
    () => buildClientRows(clients, projects, invoices, today),
    [clients, projects, invoices, today],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: ["finance"] });

  async function sendClient(client: ClientRow, projectIds: string[]) {
    const chosen = client.projects.filter((project) => projectIds.includes(project.id));
    if (!chosen.length) return;
    const monthlyTotal = chosen.reduce((sum, project) => sum + project.fee, 0);
    if (
      !window.confirm(
        `Registrar como em aberto e enviar a fatura de ${chosen.length} projeto(s), no total de ${brl(monthlyTotal)}, para ${client.name} (${client.email})?\n\nCada confirmação registra novas faturas para os projetos selecionados, mesmo que já existam faturas neste mês.`,
      )
    ) {
      return;
    }
    setSendingClient(client.id);
    try {
      const result = await sendSelectedClientInvoices({
        data: { clientId: client.id, projectIds },
      });
      toast.success(
        `Fatura de ${brl(result.total)} registrada em aberto e enviada para ${client.name}`,
      );
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao enviar fatura");
    } finally {
      setSendingClient(null);
    }
  }

  async function handleDeleteInvoice(id: string) {
    if (!window.confirm("Tem certeza que deseja excluir este lançamento do extrato?")) return;
    setDeletingId(id);
    try {
      const { error } = await supabase.from("invoices").delete().eq("id", id);
      if (error) throw error;
      toast.success("Lançamento excluído com sucesso");
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao excluir lançamento");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="Financeiro & Recorrência"
        subtitle="Mensalidade R$ 147 (contratos a partir de agosto) ou R$ 200 — virada para R$ 200 em 1º de janeiro."
        action={
          isOwner && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setReceiptOpen(true)}>
                <Plus className="h-4 w-4" /> Novo recebimento
              </Button>
              <Button variant="outline" onClick={() => setExpenseOpen(true)} className="border-border">
                <ArrowDownRight className="h-4 w-4 text-destructive" /> Nova saída / retirada
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    const result = await generateMonthInvoices();
                    toast.success(`${result.created} fatura(s) gerada(s)`);
                    void qc.invalidateQueries({ queryKey: ["finance"] });
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Erro ao gerar faturas");
                  }
                }}
              >
                <Receipt className="h-4 w-4" /> Gerar faturas do mês
              </Button>
            </div>
          )
        }
      />

      {financeIsError && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
        >
          Não foi possível carregar os dados do Financeiro. Atualize a página ou verifique as
          permissões e a conexão com o banco. Detalhe: {financeError?.message}
        </div>
      )}

      {/* Cards Principais com Saldo Synex */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Saldo Synex"
          value={
            <div className="flex items-center justify-between">
              <span className={synexBalance >= 0 ? "text-success" : "text-destructive"}>
                {brl(synexBalance)}
              </span>
              {isOwner && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  title="Ajustar Saldo Synex"
                  onClick={() => setBalanceDialogOpen(true)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          }
          hint={expensesPaid > 0 ? `Líquido (descontando ${brl(expensesPaid)} de saídas)` : "Saldo em conta"}
        />
        <StatCard label="Recorrência mensal" value={brl(mrr)} />
        <StatCard
          label="Total recebido"
          value={brl(received)}
          hint={setupsTotal > 0 ? `Inclui ${brl(setupsTotal)} de setups` : undefined}
        />
        <StatCard
          label="Em aberto"
          value={brl(open.reduce((sum, invoice) => sum + Number(invoice.amount), 0))}
          hint={`${open.length} fatura(s)`}
        />
      </div>

      {/* Extrato de Lançamentos & Auditoria */}
      <Panel
        title="Extrato de Lançamentos"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Filtro por Cliente */}
            <Select value={clientFilter} onValueChange={setClientFilter}>
              <SelectTrigger className="h-8 w-[180px] bg-field text-xs">
                <SelectValue placeholder="Todos os clientes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os clientes</SelectItem>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name || c.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Filtro por Tipo */}
            <Select value={typeFilter} onValueChange={(v: any) => setTypeFilter(v)}>
              <SelectTrigger className="h-8 w-[140px] bg-field text-xs">
                <SelectValue placeholder="Tipo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas as transações</SelectItem>
                <SelectItem value="income">Apenas Entradas</SelectItem>
                <SelectItem value="expense">Apenas Saídas</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      >
        {/* Banner do Cliente Selecionado */}
        {selectedClientInfo && (
          <div className="mb-4 flex flex-col gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-primary" />
              <span>
                Filtrando por <strong>{selectedClientInfo.name}</strong> ({selectedClientInfo.projectCount} projeto(s))
              </span>
            </div>
            <div className="font-mono text-sm font-semibold text-primary">
              Total já investido na Synex: {brl(selectedClientInfo.totalInvested)}
            </div>
          </div>
        )}

        {filteredInvoices.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nenhum lançamento encontrado para os filtros selecionados.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-3">Data</th>
                  <th className="p-3">Tipo</th>
                  <th className="p-3">Projeto / Vínculo</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Valor</th>
                  {isOwner && <th className="p-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredInvoices.map((inv) => {
                  const proj = projects.find((p) => p.id === inv.project_id);
                  const client = proj ? clients.find((c) => c.id === proj.client_id) : null;
                  const isExpense = inv.type === "expense";

                  return (
                    <tr key={inv.id} className="hover:bg-muted/30">
                      <td className="p-3 text-xs text-muted-foreground">
                        {new Date(inv.paid_at || inv.created_at).toLocaleDateString("pt-BR")}
                      </td>
                      <td className="p-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
                            isExpense
                              ? "bg-destructive/10 text-destructive"
                              : "bg-success/10 text-success"
                          }`}
                        >
                          {isExpense ? (
                            <>
                              <ArrowDownRight className="h-3 w-3" /> Saída
                            </>
                          ) : (
                            <>
                              <ArrowUpRight className="h-3 w-3" /> Entrada
                            </>
                          )}
                        </span>
                      </td>
                      <td className="p-3">
                        <p className="font-medium">
                          {proj ? proj.name : isExpense ? "Saída Geral / Synex" : "Recebimento Avulso"}
                        </p>
                        {client && (
                          <p className="text-xs text-muted-foreground">
                            {client.full_name || client.email}
                          </p>
                        )}
                        {inv.description && (
                          <p className="mt-0.5 text-xs font-mono text-muted-foreground">
                            {inv.description}
                          </p>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge variant={inv.status === "paid" ? "default" : "secondary"}>
                          {inv.status === "paid" ? "Pago" : "Pendente"}
                        </Badge>
                      </td>
                      <td className="p-3 font-mono font-medium">
                        <span className={isExpense ? "text-destructive" : "text-success"}>
                          {isExpense ? "-" : "+"}
                          {brl(Number(inv.amount))}
                        </span>
                      </td>
                      {isOwner && (
                        <td className="p-3 text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              title="Editar valor ou data"
                              onClick={() => setEditingInvoice(inv)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                              title="Excluir lançamento"
                              disabled={deletingId === inv.id}
                              onClick={() => handleDeleteInvoice(inv.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Faturamento por Cliente */}
      <Panel title="Clientes & Faturamento do Mês">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum cliente cadastrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-4">Cliente</th>
                  <th className="p-4">Projetos</th>
                  <th className="p-4">Total mensal</th>
                  <th className="p-4">Fatura atual</th>
                  {isOwner && <th className="p-4 text-right">Ação</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((client) => {
                  const clientSelected = selectedProjects[client.id] ?? client.projects.map((p) => p.id);
                  const selectedCount = clientSelected.length;
                  const selectedTotal = client.projects
                    .filter((p) => clientSelected.includes(p.id))
                    .reduce((sum, p) => sum + p.fee, 0);

                  return (
                    <tr key={client.id} className="hover:bg-muted/30">
                      <td className="p-4">
                        <p className="font-medium">{client.name}</p>
                        <p className="text-xs text-muted-foreground">{client.email}</p>
                      </td>
                      <td className="p-4">
                        <div className="space-y-1">
                          {client.projects.map((project) => (
                            <label
                              key={project.id}
                              className="flex items-center gap-2 text-xs text-muted-foreground"
                            >
                              <input
                                type="checkbox"
                                className="rounded border-border"
                                checked={clientSelected.includes(project.id)}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...clientSelected, project.id]
                                    : clientSelected.filter((id) => id !== project.id);
                                  setSelectedProjects((prev) => ({ ...prev, [client.id]: next }));
                                }}
                              />
                              <span>
                                {project.name} · {brl(project.fee)}
                              </span>
                            </label>
                          ))}
                        </div>
                      </td>
                      <td className="p-4 font-mono font-medium">
                        {brl(selectedTotal)}
                        {selectedCount !== client.projects.length && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            de {brl(client.monthlyTotal)}
                          </span>
                        )}
                      </td>
                      <td className="p-4">
                        <Badge
                          variant={
                            client.status === "pago"
                              ? "default"
                              : client.status === "em_aberto"
                                ? "destructive"
                                : "outline"
                          }
                        >
                          {client.status === "pago"
                            ? "Pago"
                            : client.status === "em_aberto"
                              ? "Em aberto"
                              : "Sem fatura"}
                        </Badge>
                      </td>
                      {isOwner && (
                        <td className="p-4 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={sendingClient === client.id || selectedCount === 0}
                            onClick={() => sendClient(client, clientSelected)}
                          >
                            {sendingClient === client.id ? "Enviando..." : "Enviar fatura"}
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Modais */}
      <ManualReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        clients={clients}
        projects={projects}
        onSaved={refresh}
      />

      <ExpenseReceiptDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        projects={projects}
        onSaved={refresh}
      />

      {editingInvoice && (
        <EditInvoiceDialog
          invoice={editingInvoice}
          projects={projects}
          onClose={() => setEditingInvoice(null)}
          onSaved={refresh}
        />
      )}

      {balanceDialogOpen && (
        <AdjustBalanceDialog
          open={balanceDialogOpen}
          onOpenChange={setBalanceDialogOpen}
          currentBalance={synexBalance}
          autoBalance={autoBalance}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

function ManualReceiptDialog({
  open,
  onOpenChange,
  clients,
  projects,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: ClientProfile[];
  projects: ProjectItem[];
  onSaved: () => void;
}) {
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const clientProjects = useMemo(() => {
    if (!clientId) return [];
    return projects.filter((p) => p.client_id === clientId);
  }, [clientId, projects]);

  const handleClientChange = (newClientId: string) => {
    setClientId(newClientId);
    const related = projects.filter((p) => p.client_id === newClientId);
    if (related.length === 1 && related[0]) {
      setProjectId(related[0].id);
    } else {
      setProjectId("");
    }
  };

  const handleSave = async () => {
    if (!clientId) return toast.error("Selecione o cliente.");
    if (!projectId) return toast.error("Selecione o projeto vinculado.");
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");

    setSaving(true);
    try {
      const { error } = await supabase.from("invoices").insert({
        project_id: projectId,
        amount,
        status: "paid",
        due_date: date,
        paid_at: `${date}T12:00:00.000Z`,
        notes: "Recebimento manual registrado via Synex OS (Entrada).",
        description: description.trim() || "Recebimento manual",
        type: "income",
      } as any);

      if (error) throw error;

      toast.success("Recebimento registrado com sucesso!");
      onSaved();
      onOpenChange(false);
      setClientId("");
      setProjectId("");
      setAmount(0);
      setDescription("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao registrar recebimento");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Novo recebimento por fora</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="space-y-1">
            <Label>Cliente</Label>
            <Select value={clientId} onValueChange={handleClientChange}>
              <SelectTrigger className="bg-field">
                <SelectValue placeholder="Selecione o cliente" />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name || c.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Projeto vinculado</Label>
            {clientProjects.length === 1 && clientProjects[0] ? (
              <Input
                value={clientProjects[0].name}
                disabled
                className="bg-muted text-muted-foreground"
              />
            ) : clientProjects.length > 1 ? (
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger className="bg-field">
                  <SelectValue placeholder="Escolha o projeto relacionado" />
                </SelectTrigger>
                <SelectContent>
                  {clientProjects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={clientId ? "Sem projetos vinculados" : "Selecione o cliente primeiro"}
                disabled
                className="bg-muted text-muted-foreground"
              />
            )}
          </div>

          <div className="space-y-1">
            <Label>Descrição / Motivo</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Pagamento adiantado, setup à vista, bônus"
              className="bg-field"
              maxLength={150}
            />
          </div>

          <div className="space-y-1">
            <Label>Valor recebido (R$)</Label>
            <CurrencyInput value={amount} onChange={setAmount} className="bg-field" />
          </div>

          <div className="space-y-1">
            <Label>Data do recebimento</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Registrando..." : "Registrar recebimento"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ExpenseReceiptDialog({
  open,
  onOpenChange,
  projects,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: ProjectItem[];
  onSaved: () => void;
}) {
  const [projectId, setProjectId] = useState<string>("none");
  const [category, setCategory] = useState("Retirada Pessoal / Pró-labore");
  const [customDescription, setCustomDescription] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const categories = [
    "Retirada Pessoal / Pró-labore",
    "Hospedagem & Servidores",
    "Ferramentas & Softwares (SaaS)",
    "Domínios & SSL",
    "Impostos & Taxas Bancárias",
    "Equipamentos & Infraestrutura",
    "Marketing & Anúncios",
    "Outros Gastos",
  ];

  const handleSave = async () => {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");

    setSaving(true);
    try {
      const finalDesc = customDescription.trim()
        ? `${category}: ${customDescription.trim()}`
        : category;

      const { error } = await supabase.from("invoices").insert({
        project_id: projectId === "none" ? null : projectId,
        amount,
        status: "paid",
        due_date: date,
        paid_at: `${date}T12:00:00.000Z`,
        notes: "Saída/Despesa registrada internamente no Synex OS.",
        description: finalDesc,
        type: "expense",
      } as any);

      if (error) throw error;

      toast.success("Saída registrada no extrato!");
      onSaved();
      onOpenChange(false);
      setProjectId("none");
      setCategory("Retirada Pessoal / Pró-labore");
      setCustomDescription("");
      setAmount(0);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao registrar saída");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Registrar saída / retirada</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="space-y-1">
            <Label>Categoria da saída</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Projeto vinculado (opcional)</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="bg-field">
                <SelectValue placeholder="Geral da Synex (sem projeto)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Geral da Synex (sem projeto)</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Detalhe / Descrição</Label>
            <Input
              value={customDescription}
              onChange={(e) => setCustomDescription(e.target.value)}
              placeholder="Ex: Renovação Cloudflare, almoço, pró-labore"
              className="bg-field"
              maxLength={150}
            />
          </div>

          <div className="space-y-1">
            <Label>Valor da saída (R$)</Label>
            <CurrencyInput value={amount} onChange={setAmount} className="bg-field" />
          </div>

          <div className="space-y-1">
            <Label>Data do pagamento / retirada</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving} variant="destructive">
              {saving ? "Registrando..." : "Registrar saída"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditInvoiceDialog({
  invoice,
  projects,
  onClose,
  onSaved,
}: {
  invoice: InvoiceItem;
  projects: ProjectItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(Number(invoice.amount) || 0);
  const [status, setStatus] = useState(invoice.status || "paid");
  const [type, setType] = useState(invoice.type || "income");
  const [date, setDate] = useState(() => (invoice.due_date || invoice.created_at).slice(0, 10));
  const [description, setDescription] = useState(invoice.description || "");
  const [saving, setSaving] = useState(false);

  const proj = projects.find((p) => p.id === invoice.project_id);

  const handleSave = async () => {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");

    setSaving(true);
    try {
      const { error } = await supabase
        .from("invoices")
        .update({
          amount,
          status,
          type,
          due_date: date,
          description: description.trim() || null,
          paid_at: status === "paid" ? `${date}T12:00:00.000Z` : null,
        } as any)
        .eq("id", invoice.id);

      if (error) throw error;

      toast.success("Lançamento atualizado com sucesso!");
      onSaved();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao atualizar lançamento");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Editar lançamento</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div>
            <p className="text-xs text-muted-foreground">Vínculo</p>
            <p className="font-medium text-foreground">
              {proj ? proj.name : "Geral da Synex / Avulso"}
            </p>
          </div>

          <div className="space-y-1">
            <Label>Tipo de movimentação</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="income">Entrada (+ Recebimento)</SelectItem>
                <SelectItem value="expense">Saída (- Despesa/Retirada)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Descrição / Anotação</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Pagamento adiantado, setup, etc."
              className="bg-field"
              maxLength={150}
            />
          </div>

          <div className="space-y-1">
            <Label>Valor (R$)</Label>
            <CurrencyInput value={amount} onChange={setAmount} className="bg-field" />
          </div>

          <div className="space-y-1">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="paid">Pago</SelectItem>
                <SelectItem value="pending">Pendente (Em aberto)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Data</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Salvando..." : "Salvar alterações"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AdjustBalanceDialog({
  open,
  onOpenChange,
  currentBalance,
  autoBalance,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentBalance: number;
  autoBalance: number;
  onSaved: () => void;
}) {
  const [targetValue, setTargetValue] = useState(currentBalance);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const difference = targetValue - autoBalance;

      const { error } = await (supabase.from("system_settings") as any)
        .update({ finance_adjustment_balance: difference })
        .eq("id", 1);

      if (error) throw error;

      toast.success("Saldo Synex atualizado com sucesso!");
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao atualizar saldo");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const { error } = await (supabase.from("system_settings") as any)
        .update({ finance_adjustment_balance: 0 })
        .eq("id", 1);

      if (error) throw error;

      toast.success("Ajuste manual zerado. Saldo restaurado para o cálculo automático.");
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao resetar ajuste");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Ajustar Saldo Synex</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <p className="text-xs text-muted-foreground">
            Defina o saldo líquido real que você possui agora. O sistema calcula a diferença
            automaticamente e continua somando novos recebimentos e subtraindo novas despesas normalmente.
          </p>

          <div className="space-y-1">
            <Label>Saldo líquido desejado (R$)</Label>
            <CurrencyInput value={targetValue} onChange={setTargetValue} className="bg-field" />
          </div>

          <div className="flex items-center justify-between pt-2">
            <Button variant="ghost" size="sm" onClick={handleReset} disabled={saving} className="text-xs">
              Zerar ajuste
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancelar
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving ? "Salvando..." : "Salvar saldo"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
