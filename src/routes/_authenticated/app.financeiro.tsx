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
import { generateMonthInvoices } from "@/lib/admin.functions";
import { sendSelectedClientInvoices } from "@/lib/selected-client-invoices.functions";
import { PageTitle, Panel, StatCard } from "@/components/synex/ui-bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "@/components/ui/currency-input";

export const Route = createFileRoute("/_authenticated/app/financeiro")({
  head: () => ({
    meta: [
      { title: "Financeiro & Recorrência — Synex OS" },
      { name: "description", content: "Fluxo de faturamento, faturas, extrato e recorrência." },
      { property: "og:title", content: "Financeiro & Recorrência — Synex OS" },
      { property: "og:description", content: "Fluxo de faturamento, faturas, extrato e recorrência." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Finance,
});

function Finance() {
  const { isOwner } = useMe();
  const qc = useQueryClient();

  const [clientFilter, setClientFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");
  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<any | null>(null);
  const [selectedProjects, setSelectedProjects] = useState<Record<string, string[]>>({});
  const [sendingClient, setSendingClient] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "v3"],
    queryFn: async () => {
      const [clientsRes, projectsRes, invoicesRes, settingsRes] = await Promise.all([
        supabase.from("clients").select("id, name, email, billing_active").order("name"),
        supabase
          .from("projects")
          .select("id, client_id, name, contract_date, billing_active, setup_price")
          .order("name"),
        supabase
          .from("invoices")
          .select("id, client_id, project_id, amount, status, due_date, paid_at, pix_code, created_at, description, type")
          .order("created_at", { ascending: false }),
        supabase
          .from("system_settings")
          .select("finance_adjustment_total, finance_adjustment_mrr, finance_adjustment_balance")
          .limit(1)
          .maybeSingle(),
      ]);

      if (clientsRes.error) throw clientsRes.error;
      if (projectsRes.error) throw projectsRes.error;
      if (invoicesRes.error) throw invoicesRes.error;

      return {
        clients: clientsRes.data ?? [],
        projects: projectsRes.data ?? [],
        invoices: invoicesRes.data ?? [],
        settings: settingsRes.data ?? {
          finance_adjustment_total: 0,
          finance_adjustment_mrr: 0,
          finance_adjustment_balance: 0,
        },
      };
    },
  });

  const clients = data?.clients ?? [];
  const projects = data?.projects ?? [];
  const invoices = data?.invoices ?? [];
  const settings = data?.settings ?? {
    finance_adjustment_total: 0,
    finance_adjustment_mrr: 0,
    finance_adjustment_balance: 0,
  };

  const clientsMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const projectsMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const clientRows = useMemo<ClientRow[]>(() => {
    return buildClientRows(clients, projects);
  }, [clients, projects]);

  const totalMrrCalculated = useMemo(() => {
    return clientRows.reduce((acc, c) => acc + c.totalMrr, 0);
  }, [clientRows]);

  const totalInvoicedPaid = useMemo(() => {
    return invoices
      .filter((inv) => inv.status === "paid" && inv.type !== "expense")
      .reduce((acc, inv) => acc + Number(inv.amount || 0), 0);
  }, [invoices]);

  const totalExpenses = useMemo(() => {
    return invoices
      .filter((inv) => inv.type === "expense")
      .reduce((acc, inv) => acc + Number(inv.amount || 0), 0);
  }, [invoices]);

  const totalSetups = useMemo(() => {
    return projects.reduce((acc, p) => acc + Number(p.setup_price || 0), 0);
  }, [projects]);

  const totalGrossRevenue = useMemo(() => {
    const base = totalInvoicedPaid + totalSetups;
    return base + Number(settings.finance_adjustment_total || 0);
  }, [totalInvoicedPaid, totalSetups, settings.finance_adjustment_total]);

  const totalMrr = useMemo(() => {
    return totalMrrCalculated + Number(settings.finance_adjustment_mrr || 0);
  }, [totalMrrCalculated, settings.finance_adjustment_mrr]);

  const netBalance = useMemo(() => {
    const base = totalInvoicedPaid + totalSetups - totalExpenses;
    return base + Number(settings.finance_adjustment_balance || 0);
  }, [totalInvoicedPaid, totalSetups, totalExpenses, settings.finance_adjustment_balance]);

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (clientFilter !== "all" && inv.client_id !== clientFilter) return false;
      if (typeFilter === "income" && inv.type === "expense") return false;
      if (typeFilter === "expense" && inv.type !== "expense") return false;
      return true;
    });
  }, [invoices, clientFilter, typeFilter]);

  const clientSpecificTotal = useMemo(() => {
    if (clientFilter === "all") return null;
    const clientProjects = projects.filter((p) => p.client_id === clientFilter);
    const clientSetups = clientProjects.reduce((acc, p) => acc + Number(p.setup_price || 0), 0);
    const clientPaidInvoices = invoices
      .filter((inv) => inv.client_id === clientFilter && inv.status === "paid" && inv.type !== "expense")
      .reduce((acc, inv) => acc + Number(inv.amount || 0), 0);
    return clientSetups + clientPaidInvoices;
  }, [clientFilter, projects, invoices]);

  function toggleProjectSelection(clientId: string, projectId: string) {
    setSelectedProjects((prev) => {
      const current = prev[clientId] ?? [];
      const exists = current.includes(projectId);
      const next = exists ? current.filter((id) => id !== projectId) : [...current, projectId];
      return { ...prev, [clientId]: next };
    });
  }

  async function handleSendSelected(clientId: string) {
    const list = selectedProjects[clientId] ?? [];
    if (list.length === 0) {
      toast.error("Selecione pelo menos um projeto ativo para faturar.");
      return;
    }
    setSendingClient(clientId);
    try {
      const result = await sendSelectedClientInvoices({
        data: { clientId, projectIds: list },
      });
      toast.success(
        `Fatura de ${brl(result.invoice.amount)} enviada com sucesso para ${result.client.name}!`
      );
      setSelectedProjects((prev) => ({ ...prev, [clientId]: [] }));
      void qc.invalidateQueries({ queryKey: ["finance"] });
    } catch (e: any) {
      toast.error(e?.message || "Falha ao registrar e enviar faturas.");
    } finally {
      setSendingClient(null);
    }
  }

  async function handleDeleteInvoice(id: string) {
    if (!confirm("Tem certeza que deseja excluir esta transação do extrato?")) return;
    try {
      const { error } = await supabase.from("invoices").delete().eq("id", id);
      if (error) throw error;
      toast.success("Transação excluída com sucesso.");
      void qc.invalidateQueries({ queryKey: ["finance"] });
    } catch (e: any) {
      toast.error(e?.message || "Erro ao excluir transação.");
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <PageTitle subtitle="Faturamento, cobrança e extrato financeiro">Financeiro</PageTitle>
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-6 text-rose-300">
          <p className="font-semibold">Não foi possível carregar os dados do Financeiro.</p>
          <p className="mt-1 text-xs opacity-80">{(error as Error).message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <PageTitle subtitle="Faturamento, cobrança, saldo líquido e extrato">Financeiro</PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => setNewEntryOpen(true)}
            variant="default"
            className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" /> Novo lançamento
          </Button>

          {isOwner && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  const result = await generateMonthInvoices();
                  toast.success(`${result.created} fatura(s) gerada(s)`);
                  void qc.invalidateQueries({ queryKey: ["finance"] });
                } catch (e: any) {
                  toast.error(e.message || "Erro ao gerar faturas");
                }
              }}
            >
              Gerar faturas do mês
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Saldo Synex"
          value={isLoading ? "—" : brl(netBalance)}
          helper="Líquido em conta (entradas - saídas)"
          icon={Wallet}
        />
        <StatCard
          label="Total Recebido (Bruto)"
          value={isLoading ? "—" : brl(totalGrossRevenue)}
          helper={`Faturas: ${brl(totalInvoicedPaid)} | Setups: ${brl(totalSetups)}`}
          icon={ArrowUpRight}
        />
        <StatCard
          label="Despesas & Retiradas"
          value={isLoading ? "—" : brl(totalExpenses)}
          helper="Custos operacionais e retiradas"
          icon={ArrowDownRight}
        />
        <StatCard
          label="Recorrência Mensal (MRR)"
          value={isLoading ? "—" : `${brl(totalMrr)}/mês`}
          helper={`${projects.filter((p) => p.billing_active).length} sites ativos com cobrança`}
          icon={Receipt}
        />
      </div>

      <Panel
        title="Faturamento por Cliente"
        description="Cobrança avulsa ou consolidada para clientes com um ou mais projetos"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Cliente</th>
                <th className="p-3">Projetos com cobrança ativa</th>
                <th className="p-3 text-right">Recorrência</th>
                <th className="p-3 text-right">Ação de cobrança</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clientRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted-foreground">
                    Nenhum cliente cadastrado.
                  </td>
                </tr>
              )}
              {clientRows.map((row) => {
                const selected = selectedProjects[row.client.id] ?? [];
                const activeCount = row.billableProjects.length;

                return (
                  <tr key={row.client.id} className="hover:bg-surface/50">
                    <td className="p-3">
                      <div className="font-medium text-foreground">{row.client.name}</div>
                      <div className="text-xs text-muted-foreground">{row.client.email}</div>
                    </td>
                    <td className="p-3">
                      {activeCount === 0 ? (
                        <span className="text-xs text-muted-foreground">
                          Nenhum projeto com cobrança ligada
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {row.billableProjects.map((p) => {
                            const isChecked = selected.includes(p.id);
                            const fee = monthlyFee(p.contract_date);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => toggleProjectSelection(row.client.id, p.id)}
                                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                                  isChecked
                                    ? "border-primary bg-primary/20 text-primary-foreground font-medium"
                                    : "border-border bg-surface text-muted-foreground hover:bg-surface/80"
                                }`}
                              >
                                <span>{p.name}</span>
                                <span className="opacity-70">({brl(fee)})</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right font-medium text-foreground">
                      {brl(row.totalMrr)}/mês
                    </td>
                    <td className="p-3 text-right">
                      {activeCount > 0 ? (
                        <Button
                          size="sm"
                          disabled={selected.length === 0 || sendingClient === row.client.id}
                          onClick={() => handleSendSelected(row.client.id)}
                          className="gap-1.5"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          {sendingClient === row.client.id
                            ? "Enviando..."
                            : selected.length === 0
                            ? "Selecione o projeto"
                            : `Cobrar (${selected.length})`}
                        </Button>
                      ) : (
                        <Badge variant="secondary" className="opacity-60">
                          Cobrança desligada
                        </Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Extrato de Transações & Faturas"
        description="Histórico detalhado de recebimentos, setups, despesas e pagamentos"
      >
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              <span className="text-xs font-medium text-muted-foreground">Cliente:</span>
              <select
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="rounded-md border border-input bg-field px-2.5 py-1 text-xs text-foreground"
              >
                <option value="all">Todos os clientes ({invoices.length})</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={typeFilter === "all" ? "default" : "outline"}
                onClick={() => setTypeFilter("all")}
                className="h-7 text-xs"
              >
                Todas
              </Button>
              <Button
                size="sm"
                variant={typeFilter === "income" ? "default" : "outline"}
                onClick={() => setTypeFilter("income")}
                className="h-7 text-xs text-emerald-400"
              >
                Entradas
              </Button>
              <Button
                size="sm"
                variant={typeFilter === "expense" ? "default" : "outline"}
                onClick={() => setTypeFilter("expense")}
                className="h-7 text-xs text-rose-400"
              >
                Saídas
              </Button>
            </div>
          </div>

          {clientSpecificTotal !== null && (
            <div className="rounded-lg border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs text-primary">
              Total investido por este cliente: <strong>{brl(clientSpecificTotal)}</strong>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Data</th>
                <th className="p-3">Tipo</th>
                <th className="p-3">Cliente / Descrição</th>
                <th className="p-3">Projeto</th>
                <th className="p-3 text-right">Valor</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    Nenhuma transação encontrada com os filtros selecionados.
                  </td>
                </tr>
              )}
              {filteredInvoices.map((inv) => {
                const client = inv.client_id ? clientsMap.get(inv.client_id) : null;
                const project = inv.project_id ? projectsMap.get(inv.project_id) : null;
                const dateRef = inv.paid_at || inv.due_date || inv.created_at;
                const formattedDate = dateRef ? new Date(dateRef).toLocaleDateString("pt-BR") : "—";
                const isExpense = inv.type === "expense";

                return (
                  <tr key={inv.id} className="hover:bg-surface/50">
                    <td className="p-3 text-xs text-muted-foreground">{formattedDate}</td>
                    <td className="p-3">
                      {isExpense ? (
                        <Badge variant="outline" className="border-rose-500/30 text-rose-400 gap-1 text-[11px]">
                          <ArrowDownRight className="h-3 w-3" /> Saída
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-emerald-500/30 text-emerald-400 gap-1 text-[11px]">
                          <ArrowUpRight className="h-3 w-3" /> Entrada
                        </Badge>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-foreground">
                        {client ? client.name : isExpense ? "Despesa Synex" : "Lançamento Avulso"}
                      </div>
                      {inv.description && (
                        <div className="text-xs text-muted-foreground italic">{inv.description}</div>
                      )}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{project?.name ?? "—"}</td>
                    <td
                      className={`p-3 text-right font-medium ${
                        isExpense ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      {isExpense ? `- ${brl(inv.amount)}` : `+ ${brl(inv.amount)}`}
                    </td>
                    <td className="p-3 text-center">
                      <Badge
                        variant={
                          inv.status === "paid"
                            ? "default"
                            : inv.status === "pending"
                            ? "secondary"
                            : "outline"
                        }
                        className="capitalize text-xs"
                      >
                        {inv.status === "paid" ? "Pago" : inv.status === "pending" ? "Pendente" : inv.status}
                      </Badge>
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          title="Editar lançamento"
                          onClick={() => setEditingInvoice(inv)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-rose-400"
                          title="Excluir lançamento"
                          onClick={() => handleDeleteInvoice(inv.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <NewManualEntryDialog
        open={newEntryOpen}
        onClose={() => setNewEntryOpen(false)}
        clients={clients}
        projects={projects}
      />

      {editingInvoice && (
        <EditInvoiceDialog
          invoice={editingInvoice}
          onClose={() => setEditingInvoice(null)}
        />
      )}
    </div>
  );
}

function NewManualEntryDialog({
  open,
  onClose,
  clients,
  projects,
}: {
  open: boolean;
  onClose: () => void;
  clients: any[];
  projects: any[];
}) {
  const qc = useQueryClient();
  const [entryType, setEntryType] = useState<"income" | "expense">("income");
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [amount, setAmount] = useState<number>(0);
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<"paid" | "pending">("paid");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);

  const clientProjects = useMemo(() => {
    if (!clientId) return [];
    return projects.filter((p) => p.client_id === clientId);
  }, [projects, clientId]);

  function handleClientChange(id: string) {
    setClientId(id);
    const related = projects.filter((p) => p.client_id === id);
    if (related.length === 1) {
      setProjectId(related[0].id);
    } else {
      setProjectId("");
    }
  }

  async function handleSave() {
    if (amount <= 0) {
      toast.error("O valor deve ser maior que R$ 0,00");
      return;
    }

    setLoading(true);
    try {
      const payload: any = {
        amount,
        status,
        due_date: dueDate,
        paid_at: status === "paid" ? dueDate : null,
        description: description || null,
        type: entryType,
        client_id: clientId || null,
        project_id: projectId || null,
      };

      const { error } = await supabase.from("invoices").insert(payload);
      if (error) throw error;

      toast.success(
        entryType === "expense" ? "Despesa registrada no extrato" : "Recebimento registrado com sucesso"
      );
      void qc.invalidateQueries({ queryKey: ["finance"] });
      onClose();
      setAmount(0);
      setDescription("");
      setClientId("");
      setProjectId("");
    } catch (e: any) {
      toast.error(e?.message || "Falha ao registrar lançamento");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Novo Lançamento Financeiro</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="flex gap-2">
            <Button
              type="button"
              className="flex-1"
              variant={entryType === "income" ? "default" : "outline"}
              onClick={() => setEntryType("income")}
            >
              Recebimento (Entrada)
            </Button>
            <Button
              type="button"
              className="flex-1"
              variant={entryType === "expense" ? "destructive" : "outline"}
              onClick={() => setEntryType("expense")}
            >
              Despesa (Saída)
            </Button>
          </div>

          {entryType === "income" ? (
            <>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Cliente</label>
                <select
                  value={clientId}
                  onChange={(e) => handleClientChange(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-field p-2 text-sm text-foreground"
                >
                  <option value="">Selecione um cliente (opcional)</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {clientId && (
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Projeto Relacionado</label>
                  {clientProjects.length === 1 ? (
                    <Input
                      disabled
                      value={clientProjects[0].name}
                      className="mt-1 bg-muted/50 text-muted-foreground cursor-not-allowed"
                    />
                  ) : clientProjects.length > 1 ? (
                    <select
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-field p-2 text-sm text-foreground"
                    >
                      <option value="">Selecione o projeto</option>
                      {clientProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground italic">
                      Este cliente não possui projetos cadastrados.
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <div>
              <label className="text-xs font-medium text-muted-foreground">Vincular a Cliente (opcional)</label>
              <select
                value={clientId}
                onChange={(e) => handleClientChange(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-field p-2 text-sm text-foreground"
              >
                <option value="">Sem cliente (Custo interno Synex)</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-muted-foreground">Valor (R$)</label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              placeholder="R$ 0,00"
              className="mt-1 bg-field text-base font-medium"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground">Descrição / Motivo</label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={entryType === "expense" ? "Ex: Hospedagem servidor, domínio, etc." : "Ex: Setup adiantado, serviço avulso..."}
              className="mt-1 bg-field text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Data</label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 bg-field text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="mt-1 w-full rounded-md border border-input bg-field p-2 text-sm text-foreground"
              >
                <option value="paid">Confirmado (Pago)</option>
                <option value="pending">Pendente</option>
              </select>
            </div>
          </div>

          <Button
            onClick={handleSave}
            disabled={loading}
            className="w-full mt-2"
          >
            {loading ? "Salvando..." : "Registrar lançamento"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditInvoiceDialog({
  invoice,
  onClose,
}: {
  invoice: any;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState<number>(Number(invoice.amount) || 0);
  const [description, setDescription] = useState(invoice.description || "");
  const [status, setStatus] = useState<string>(invoice.status || "pending");
  const [dueDate, setDueDate] = useState(invoice.due_date || "");
  const [loading, setLoading] = useState(false);

  async function handleUpdate() {
    setLoading(true);
    try {
      const { error } = await supabase
        .from("invoices")
        .update({
          amount,
          description: description || null,
          status,
          due_date: dueDate || null,
          paid_at: status === "paid" ? invoice.paid_at || dueDate || new Date().toISOString() : null,
        })
        .eq("id", invoice.id);

      if (error) throw error;

      toast.success("Lançamento atualizado com sucesso.");
      void qc.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    } catch (e: any) {
      toast.error(e?.message || "Erro ao atualizar lançamento.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar Lançamento</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Valor (R$)</label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              className="mt-1 bg-field text-base font-medium"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground">Descrição</label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 bg-field text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Data</label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 bg-field text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-field p-2 text-sm text-foreground"
              >
                <option value="paid">Pago</option>
                <option value="pending">Pendente</option>
                <option value="canceled">Cancelado</option>
              </select>
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <Button variant="outline" className="flex-1" onClick={onClose} disabled={loading}>
              Cancelar
            </Button>
            <Button className="flex-1" onClick={handleUpdate} disabled={loading}>
              {loading ? "Salvando..." : "Salvar alterações"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
