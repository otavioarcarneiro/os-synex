import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Receipt, Pencil, Trash2, ArrowUpRight, ArrowDownRight, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { generateMonthInvoices, notifyInvoicePaid } from "@/lib/admin.functions";
import { sendClientInvoiceReminder, sendSelectedClientInvoices } from "@/lib/selected-client-invoices.functions";
import { brl, monthlyFee } from "@/lib/pricing";
import { PageTitle, Panel, StatCard, PIX_KEY } from "@/components/synex/ui-bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FinanceClients } from "@/components/synex/finance-clients";
import { buildClientRows, type ClientInvoice, type ClientRow } from "@/lib/finance-clients";

export const Route = createFileRoute("/_authenticated/app/financeiro")({
  head: () => ({
    meta: [
      { title: "Financeiro — Synex OS" },
      { name: "description", content: "Faturas e recorrência da Synex." },
      { property: "og:title", content: "Financeiro — Synex OS" },
      { property: "og:description", content: "Faturas e recorrência da Synex." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Finance,
});

function dateInSaoPaulo(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: "year" | "month" | "day") =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const EXPENSE_CATEGORIES = [
  "Retirada Pessoal / Pró-labore",
  "Servidor / Infraestrutura",
  "Ferramentas / Softwares",
  "Domínios / Hospedagem",
  "Impostos / Taxas",
  "Equipamentos",
  "Marketing / Anúncios",
  "Outros",
];

function Finance() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const isOwner = me?.primaryRole === "owner";
  const [sendingReminder, setSendingReminder] = useState<string | null>(null);
  const [sendingClient, setSendingClient] = useState<string | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [balanceDialogOpen, setBalanceDialogOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<any | null>(null);

  // Filtros do extrato
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const {
    data,
    error: financeError,
    isError: financeIsError,
  } = useQuery({
    queryKey: ["finance"],
    queryFn: async () => {
      const [inv, proj, settings, roles] = await Promise.all([
        supabase
          .from("invoices")
          .select("id,project_id,amount,due_date,status,paid_at,sent_at,created_at,description,type" as any)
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

      const queryError = inv.error ?? proj.error ?? settings.error ?? roles.error;
      if (queryError) {
        throw new Error(`Falha ao carregar os dados financeiros: ${queryError.message}`);
      }

      const projects = proj.data ?? [];
      const ids = [
        ...new Set([
          ...(roles.data ?? []).map((role) => role.user_id),
          ...projects.map((project) => project.client_id),
        ]),
      ];

      const clientsResult = ids.length
        ? await supabase
            .from("profiles")
            .select("id,full_name,email,phone")
            .in("id", ids)
        : { data: [], error: null };

      if (clientsResult.error) {
        throw new Error(`Falha ao carregar os clientes: ${clientsResult.error.message}`);
      }

      return {
        invoices: (inv.data ?? []) as any[],
        projects,
        clients: clientsResult.data ?? [],
        billingOn: settings.data?.billing_enabled ?? false,
        settings: settings.data as any,
      };
    },
  });

  const invoices = data?.invoices ?? [];
  const projects = data?.projects ?? [];
  const clients = data?.clients ?? [];
  const today = dateInSaoPaulo();
  const currentYearMonth = today.slice(0, 7); // Ex: "2026-12"

  // Recorrência mensal (MRR)
  const autoMrr = projects
    .filter((project) => project.billing_enabled)
    .reduce((sum, project) => sum + monthlyFee(project.contract_start), 0);
  const mrr = Math.max(0, autoMrr + Number(data?.settings?.finance_adjustment_mrr || 0));

  // Entradas pagas (faturas normais e manuais que não são saídas)
  const incomeInvoicesPaid = invoices
    .filter((invoice) => invoice.status === "paid" && invoice.type !== "expense")
    .reduce((sum, invoice) => sum + Number(invoice.amount), 0);
  const setupsTotal = projects.reduce((sum, project) => sum + Number(project.setup_price || 0), 0);
  const autoReceived = incomeInvoicesPaid + setupsTotal;
  const received = Math.max(0, autoReceived + Number(data?.settings?.finance_adjustment_total || 0));

  // Saídas / Despesas pagas
  const expensesPaid = invoices
    .filter((invoice) => invoice.status === "paid" && invoice.type === "expense")
    .reduce((sum, invoice) => sum + Number(invoice.amount), 0);

  // Saldo Synex (Líquido: Entradas - Saídas + Ajuste direto na canetinha)
  const autoBalance = autoReceived - expensesPaid;
  const synexBalance = autoBalance + Number(data?.settings?.finance_adjustment_balance || 0);

  // Faturas em aberto (a receber)
  const open = invoices.filter((invoice) => invoice.status === "pending" && invoice.type !== "expense");

  // Controle mensal (Desempenho deste Mês)
  const currentMonthName = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(
    new Date()
  );
  const projectsStartedThisMonth = projects.filter(
    (p) => p.contract_start && p.contract_start.startsWith(currentYearMonth)
  );
  const monthInvoicesPaid = invoices
    .filter(
      (inv) =>
        inv.status === "paid" &&
        inv.type !== "expense" &&
        (inv.paid_at || inv.due_date || inv.created_at || "").startsWith(currentYearMonth)
    )
    .reduce((sum, inv) => sum + Number(inv.amount), 0);
  const monthSetups = projectsStartedThisMonth.reduce(
    (sum, p) => sum + Number(p.setup_price || 0),
    0
  );
  const monthRevenue = monthInvoicesPaid + monthSetups;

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
      .filter((inv) => inv.status === "paid" && inv.type !== "expense" && clientProjectIds.has(inv.project_id))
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
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível enviar a fatura");
    } finally {
      setSendingClient(null);
      await refresh();
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    }
  }

  async function sendReminder(client: ClientRow) {
    if (!window.confirm(`Reenviar as faturas em aberto para ${client.email}?`)) return;
    setSendingReminder(client.id);
    try {
      await sendClientInvoiceReminder({ data: { clientId: client.id } });
      toast.success("Lembrete enviado ao cliente");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível enviar o lembrete");
    } finally {
      setSendingReminder(null);
      await refresh();
    }
  }

  async function markPaid(invoice: ClientInvoice) {
    const { error } = await supabase
      .from("invoices")
      .update({ status: "paid", paid_at: new Date().toISOString() })
      .eq("id", invoice.id);
    if (error) return toast.error(error.message);

    toast.success("Baixa registrada");
    void refresh();
    notifyInvoicePaid({ data: { invoiceId: invoice.id } })
      .then((result) => result.sent && toast.success("Agradecimento enviado ao cliente"))
      .catch(() => toast.error("Baixa feita, mas o e-mail de agradecimento falhou"));
  }

  async function deleteInvoice(id: string) {
    if (!window.confirm("Deseja realmente excluir este lançamento do histórico?")) return;
    const { error } = await supabase.from("invoices").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Lançamento excluído");
    refresh();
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
          permissões e a conexão com o banco. Detalhe: {financeError.message}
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

      {/* Bloco de Controle Mensal */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-semibold capitalize text-foreground">
                Desempenho de {currentMonthName}
              </h3>
              <p className="text-xs text-muted-foreground">
                Métricas acumuladas do mês corrente em tempo real.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 border-t border-border pt-3 sm:border-t-0 sm:pt-0">
            <div>
              <p className="text-xs text-muted-foreground">Projetos iniciados</p>
              <p className="font-mono text-lg font-semibold text-foreground">
                {projectsStartedThisMonth.length}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  {projectsStartedThisMonth.length === 1 ? "projeto" : "projetos"}
                </span>
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Faturamento do mês</p>
              <p className="font-mono text-lg font-semibold text-success">
                {brl(monthRevenue)}
              </p>
            </div>
          </div>
        </div>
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
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="h-8 w-[140px] bg-field text-xs">
                <SelectValue placeholder="Tipo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="income">Entradas</SelectItem>
                <SelectItem value="expense">Saídas</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      >
        {/* Banner de informações do cliente selecionado */}
        {selectedClientInfo && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs">
            <div>
              <span className="font-semibold text-foreground">{selectedClientInfo.name}</span>
              {selectedClientInfo.email && (
                <span className="ml-1 text-muted-foreground">({selectedClientInfo.email})</span>
              )}
              <span className="ml-2 rounded bg-primary/10 px-2 py-0.5 font-medium text-primary">
                {selectedClientInfo.projectCount}{" "}
                {selectedClientInfo.projectCount === 1 ? "projeto" : "projetos"}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Total investido pelo cliente (LTV): </span>
              <span className="font-mono font-semibold text-success">
                {brl(selectedClientInfo.totalInvested)}
              </span>
            </div>
          </div>
        )}

        {filteredInvoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma movimentação encontrada com os filtros selecionados.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">Data</th>
                  <th className="p-3">Tipo</th>
                  <th className="p-3">Projeto / Descrição</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Valor</th>
                  {isOwner && <th className="p-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredInvoices.map((inv: any) => {
                  const proj = projects.find((p) => p.id === inv.project_id);
                  const cli = clients.find((c) => c.id === proj?.client_id);
                  const isPaid = inv.status === "paid";
                  const isExpense = inv.type === "expense";

                  return (
                    <tr key={inv.id} className="hover:bg-muted/30">
                      <td className="p-3 text-xs text-muted-foreground">
                        {new Date(inv.paid_at || inv.due_date || inv.created_at).toLocaleDateString("pt-BR")}
                      </td>
                      <td className="p-3">
                        {isExpense ? (
                          <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive text-[11px]">
                            <ArrowDownRight className="mr-1 h-3 w-3 inline" /> Saída
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-success/40 bg-success/10 text-success text-[11px]">
                            <ArrowUpRight className="mr-1 h-3 w-3 inline" /> Entrada
                          </Badge>
                        )}
                      </td>
                      <td className="p-3">
                        <p className="font-medium">
                          {isExpense
                            ? inv.description || "Despesa geral Synex"
                            : proj?.name || "Recebimento avulso"}
                        </p>
                        {isExpense ? (
                          proj?.name && (
                            <p className="text-xs text-muted-foreground">Projeto: {proj.name}</p>
                          )
                        ) : (
                          <>
                            <p className="text-xs text-muted-foreground">{cli?.full_name || cli?.email || "—"}</p>
                            {inv.description && (
                              <p className="mt-1 inline-block rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                                {inv.description}
                              </p>
                            )}
                          </>
                        )}
                      </td>
                      <td className="p-3">
                        {isPaid ? (
                          <Badge variant="outline" className="border-success text-success">
                            Pago
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-warning text-warning">
                            Pendente
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 text-right font-mono font-medium">
                        {isExpense ? (
                          <span className="text-destructive">- {brl(Number(inv.amount))}</span>
                        ) : (
                          <span className="text-success">+ {brl(Number(inv.amount))}</span>
                        )}
                      </td>
                      {isOwner && (
                        <td className="p-3 text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Editar valor / data / descrição"
                              onClick={() => setEditingInvoice(inv)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Excluir lançamento"
                              onClick={() => deleteInvoice(inv.id)}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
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

      <Panel
        title="Clientes e faturas"
        action={
          <Badge
            variant="outline"
            className={
              data?.billingOn ? "border-success text-success" : "border-warning text-warning"
            }
          >
            Cobrança automática {data?.billingOn ? "ligada" : "desligada"}
          </Badge>
        }
      >
        <FinanceClients
          rows={rows}
          actions={{
            isOwner,
            sendingClient,
            sendingReminder,
            onSendClient: sendClient,
            onSendReminder: sendReminder,
            onMarkPaid: markPaid,
          }}
        />
      </Panel>

      <Panel title="Dados de pagamento">
        <p className="text-sm text-muted-foreground">
          Chave PIX (e-mail): <span className="font-mono text-foreground">{PIX_KEY}</span> — em
          nome da responsável legal da Synex Digital Presence.
        </p>
      </Panel>

      {/* Modal de Novo Recebimento (Entrada) */}
      <ManualReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        clients={clients}
        projects={projects}
        onSaved={refresh}
      />

      {/* Modal de Nova Saída / Retirada (Despesa) */}
      <ExpenseReceiptDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        projects={projects}
        onSaved={refresh}
      />

      {/* Modal de Edição (Canetinha) */}
      {editingInvoice && (
        <EditInvoiceDialog
          invoice={editingInvoice}
          onClose={() => setEditingInvoice(null)}
          onSaved={refresh}
        />
      )}

      {/* Modal da Caneta do Saldo Synex */}
      <AdjustBalanceDialog
        open={balanceDialogOpen}
        onOpenChange={setBalanceDialogOpen}
        currentBalance={synexBalance}
        autoBalance={autoBalance}
        onSaved={refresh}
      />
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
  clients: Array<{ id: string; full_name: string | null; email: string | null }>;
  projects: Array<{ id: string; name: string; client_id: string }>;
  onSaved: () => void;
}) {
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [amount, setAmount] = useState(0);
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState(() => dateInSaoPaulo());
  const [saving, setSaving] = useState(false);

  const clientProjects = useMemo(() => {
    if (!clientId) return [];
    return projects.filter((p) => p.client_id === clientId);
  }, [clientId, projects]);

  function handleSelectClient(id: string) {
    setClientId(id);
    const related = projects.filter((p) => p.client_id === id);
    if (related.length === 1 && related[0]) {
      setProjectId(related[0].id);
    } else {
      setProjectId("");
    }
  }

  async function handleSave() {
    if (!clientId) return toast.error("Selecione um cliente.");
    if (!projectId) return toast.error("Selecione o projeto relacionado.");
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await (supabase.from("invoices") as any).insert({
        project_id: projectId,
        amount: amount,
        due_date: dueDate || dateInSaoPaulo(),
        status: "paid",
        paid_at: nowIso,
        type: "income",
        description: description.trim() || null,
      });

      if (error) throw error;

      toast.success("Recebimento registrado com sucesso!");
      onSaved();
      onOpenChange(false);
      setClientId("");
      setProjectId("");
      setAmount(0);
      setDescription("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao registrar recebimento");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Novo recebimento manual</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Lançamento interno para pagamentos recebidos por fora (PIX direto, dinheiro, setup avulso).
            Nenhuma notificação por e-mail ou WhatsApp será disparada.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Cliente</Label>
            <Select value={clientId} onValueChange={handleSelectClient}>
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

          <div className="space-y-1.5">
            <Label>Projeto relacionado</Label>
            {clientProjects.length === 1 ? (
              <Input
                value={clientProjects[0]?.name ?? ""}
                disabled
                className="bg-muted text-muted-foreground opacity-80 cursor-not-allowed"
              />
            ) : clientProjects.length > 1 ? (
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger className="bg-field">
                  <SelectValue placeholder="Selecione o projeto" />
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
                placeholder={clientId ? "Cliente sem projetos cadastrados" : "Selecione o cliente primeiro"}
                disabled
                className="bg-muted text-muted-foreground opacity-70 cursor-not-allowed"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Descrição / Motivo do recebimento</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Setup pago via PIX, Manutenção avulsa, etc."
              className="bg-field"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Valor recebido (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              className="bg-field text-base font-semibold"
              placeholder="R$ 0,00"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Data do recebimento</Label>
            <Input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Salvando..." : "Registrar recebimento"}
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
  projects: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0] || "Outros");
  const [description, setDescription] = useState("");
  const [projectId, setProjectId] = useState<string>("none");
  const [amount, setAmount] = useState(0);
  const [dueDate, setDueDate] = useState(() => dateInSaoPaulo());
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");

    setSaving(true);
    try {
      const fullDescription = description.trim()
        ? `[${category}] ${description.trim()}`
        : `[${category}]`;

      const nowIso = new Date().toISOString();
      const { error } = await (supabase.from("invoices") as any).insert({
        project_id: projectId !== "none" ? projectId : null,
        amount: amount,
        due_date: dueDate || dateInSaoPaulo(),
        status: "paid",
        paid_at: nowIso,
        type: "expense",
        description: fullDescription,
      });

      if (error) throw error;

      toast.success("Saída / Retirada registrada com sucesso!");
      onSaved();
      onOpenChange(false);
      setDescription("");
      setAmount(0);
      setProjectId("none");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao registrar saída");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nova saída / retirada</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Registre custos da agência (servidor, domínio, ferramentas) ou retiradas de pró-labore.
            O valor será abatido automaticamente do Saldo Synex.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Categoria da saída</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Descrição / Detalhe</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Servidor Cloudflare, Retirada semanal, etc."
              className="bg-field"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Projeto relacionado (opcional)</Label>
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

          <div className="space-y-1.5">
            <Label>Valor da saída (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              className="bg-field text-base font-semibold"
              placeholder="R$ 0,00"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Data do pagamento / retirada</Label>
            <Input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving} variant="destructive">
              {saving ? "Salvando..." : "Registrar saída"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditInvoiceDialog({
  invoice,
  onClose,
  onSaved,
}: {
  invoice: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(Number(invoice.amount) || 0);
  const [type, setType] = useState<string>(invoice.type || "income");
  const [dueDate, setDueDate] = useState(invoice.due_date || "");
  const [status, setStatus] = useState(invoice.status || "paid");
  const [description, setDescription] = useState(invoice.description || "");
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");
    setSaving(true);
    try {
      const updates: any = {
        amount,
        type,
        due_date: dueDate,
        status,
        description: description.trim() || null,
        ...(status === "paid" && !invoice.paid_at ? { paid_at: new Date().toISOString() } : {}),
      };

      const { error } = await supabase.from("invoices").update(updates).eq("id", invoice.id);
      if (error) throw error;

      toast.success("Lançamento atualizado com sucesso!");
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar lançamento</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Ajuste o valor, tipo, data, status e a descrição deste lançamento.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Tipo de movimentação</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="income">Entrada (Recebimento)</SelectItem>
                <SelectItem value="expense">Saída / Retirada</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Descrição / Motivo</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Setup pago via PIX, Servidor, Ajuste..."
              className="bg-field"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Valor (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              className="bg-field text-base font-semibold"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Data</Label>
            <Input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="bg-field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="paid">Pago</SelectItem>
                <SelectItem value="pending">Pendente</SelectItem>
              </SelectContent>
            </Select>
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

  async function handleSave() {
    setSaving(true);
    try {
      // Diferença necessária entre o saldo automático e o valor desejado pelo proprietário
      const difference = targetValue - autoBalance;

      const { error } = await (supabase.from("system_settings") as any)
        .update({ finance_adjustment_balance: difference })
        .eq("id", 1);

      if (error) throw error;

      toast.success("Saldo Synex atualizado com sucesso!");
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar saldo");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajustar Saldo Synex</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Defina diretamente o valor real disponível em conta para a Synex. O sistema continuará
            somando e subtraindo novas movimentações normalmente a partir daqui.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Valor desejado do Saldo Synex (R$)</Label>
            <CurrencyInput
              value={targetValue}
              onChange={setTargetValue}
              className="bg-field text-lg font-semibold"
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Cálculo automático atual (Entradas - Saídas): <span className="font-mono text-foreground">{brl(autoBalance)}</span>
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Salvando..." : "Salvar saldo"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
