import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Pencil, Plus, Receipt, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { generateMonthInvoices, notifyInvoicePaid } from "@/lib/admin.functions";
import { sendClientInvoiceReminder, sendSelectedClientInvoices } from "@/lib/selected-client-invoices.functions";
import { brl, monthlyFee } from "@/lib/pricing";
import { buildClientRows, type ClientInvoice, type ClientRow, type InvoiceRow } from "@/lib/finance-clients";
import { PageTitle, Panel, StatCard, PIX_KEY } from "@/components/synex/ui-bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FinanceClients } from "@/components/synex/finance-clients";

export const Route = createFileRoute("/_authenticated/app/financeiro")({
  head: () => ({
    meta: [
      { title: "Financeiro & Recorrência — Synex OS" },
      { name: "description", content: "Faturas, recebimentos, despesas e recorrência da Synex." },
      { property: "og:title", content: "Financeiro & Recorrência — Synex OS" },
      { property: "og:description", content: "Faturas, recebimentos, despesas e recorrência da Synex." },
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

const dayLabel = (value: string | null | undefined) =>
  value ? new Date(value + "T12:00:00").toLocaleDateString("pt-BR") : "—";

function Finance() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const isOwner = me?.primaryRole === "owner";

  const [sendingReminder, setSendingReminder] = useState<string | null>(null);
  const [sendingClient, setSendingClient] = useState<string | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [clientFilter, setClientFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");

  const {
    data,
    error: financeError,
    isError: financeIsError,
  } = useQuery({
    queryKey: ["finance", "v4"],
    queryFn: async () => {
      const [inv, proj, settings, roles] = await Promise.all([
        supabase
          .from("invoices")
          .select(
            "id,project_id,amount,due_date,status,paid_at,sent_at,description,type,created_at",
          )
          .order("created_at", { ascending: false }),
        supabase
          .from("projects")
          .select("id,name,kind,client_id,billing_enabled,contract_start,setup_price"),
        supabase
          .from("system_settings")
          .select(
            "billing_enabled,finance_adjustment_total,finance_adjustment_mrr,finance_adjustment_balance",
          )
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
        ? await supabase.from("profiles").select("id,full_name,email,phone").in("id", ids)
        : { data: [], error: null };

      if (clientsResult.error) {
        throw new Error(`Falha ao carregar os clientes: ${clientsResult.error.message}`);
      }

      return {
        invoices: inv.data ?? [],
        projects,
        clients: clientsResult.data ?? [],
        billingOn: settings.data?.billing_enabled ?? false,
        adjustments: {
          total: Number(settings.data?.finance_adjustment_total ?? 0),
          mrr: Number(settings.data?.finance_adjustment_mrr ?? 0),
          balance: Number(settings.data?.finance_adjustment_balance ?? 0),
        },
      };
    },
  });

  const invoices = data?.invoices ?? [];
  const projects = data?.projects ?? [];
  const clients = data?.clients ?? [];
  const adjustments = data?.adjustments ?? { total: 0, mrr: 0, balance: 0 };
  const today = dateInSaoPaulo();

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);

  const invoiceRows = useMemo<InvoiceRow[]>(
    () =>
      invoices.map((i) => ({
        id: i.id,
        project_id: i.project_id ?? "",
        amount: Number(i.amount),
        due_date: i.due_date,
        status: i.status,
        paid_at: i.paid_at,
        sent_at: i.sent_at ?? null,
      })),
    [invoices],
  );

  const rows = useMemo(
    () => buildClientRows(clients, projects, invoiceRows, today),
    [clients, projects, invoiceRows, today],
  );

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["finance"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  // ---------- Números ----------
  const autoMrr = projects
    .filter((p) => p.billing_enabled)
    .reduce((sum, p) => sum + monthlyFee(p.contract_start), 0);
  const mrr = autoMrr + adjustments.mrr;

  const setupsTotal = projects.reduce((sum, p) => sum + Number(p.setup_price ?? 0), 0);
  const paidIncome = invoices
    .filter((i) => i.status === "paid" && i.type !== "expense")
    .reduce((sum, i) => sum + Number(i.amount), 0);
  const autoReceived = paidIncome + setupsTotal;
  const received = autoReceived + adjustments.total;

  const expensesPaid = invoices
    .filter((i) => i.status === "paid" && i.type === "expense")
    .reduce((sum, i) => sum + Number(i.amount), 0);
  const expenseCount = invoices.filter((i) => i.type === "expense").length;

  const balance = autoReceived - expensesPaid + adjustments.balance;
  const open = invoices.filter((i) => i.status === "pending" && i.type !== "expense");
  const openTotal = open.reduce((sum, i) => sum + Number(i.amount), 0);

  // ---------- Extrato ----------
  const clientOf = (invoice: { project_id: string | null }) =>
    (invoice.project_id ? projectById.get(invoice.project_id)?.client_id : null) ?? null;

  const filtered = useMemo(
    () =>
      invoices.filter((i) => {
        if (clientFilter !== "all" && clientOf(i) !== clientFilter) return false;
        if (typeFilter === "income" && i.type === "expense") return false;
        if (typeFilter === "expense" && i.type !== "expense") return false;
        return true;
      }),
    [invoices, clientFilter, typeFilter, projectById],
  );

  const clientTotal = useMemo(() => {
    if (clientFilter === "all") return null;
    const setups = projects
      .filter((p) => p.client_id === clientFilter)
      .reduce((sum, p) => sum + Number(p.setup_price ?? 0), 0);
    const paid = invoices
      .filter(
        (i) =>
          i.status === "paid" && i.type !== "expense" && clientOf(i) === clientFilter,
      )
      .reduce((sum, i) => sum + Number(i.amount), 0);
    return setups + paid;
  }, [clientFilter, projects, invoices, projectById]);

  // ---------- Ações ----------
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
      refresh();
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
      refresh();
    }
  }

  async function markPaid(invoice: ClientInvoice) {
    const { error } = await supabase
      .from("invoices")
      .update({ status: "paid", paid_at: new Date().toISOString() })
      .eq("id", invoice.id);
    if (error) return toast.error(error.message);

    toast.success("Baixa registrada");
    refresh();
    notifyInvoicePaid({ data: { invoiceId: invoice.id } })
      .then((result) => result.sent && toast.success("Agradecimento enviado ao cliente"))
      .catch(() => toast.error("Baixa feita, mas o e-mail de agradecimento falhou"));
  }

  async function removeEntry(id: string) {
    if (!window.confirm("Excluir este lançamento do extrato? Essa ação não pode ser desfeita.")) {
      return;
    }
    const { error } = await supabase.from("invoices").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Lançamento excluído.");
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
              <Button onClick={() => setEntryOpen(true)}>
                <Plus className="h-4 w-4" /> Novo lançamento
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    const result = await generateMonthInvoices();
                    toast.success(`${result.created} fatura(s) gerada(s)`);
                    refresh();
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Saldo Synex"
          value={brl(balance)}
          hint="Entradas pagas menos saídas"
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          label="Total recebido"
          value={brl(received)}
          hint={setupsTotal > 0 ? `Inclui ${brl(setupsTotal)} de setups` : "Faturas pagas + setups"}
          icon={<ArrowUpRight className="h-4 w-4" />}
        />
        <StatCard
          label="Despesas & retiradas"
          value={brl(expensesPaid)}
          hint={`${expenseCount} lançamento(s) registrados`}
          icon={<ArrowDownRight className="h-4 w-4" />}
        />
        <StatCard
          label="Recorrência mensal"
          value={`${brl(mrr)}/mês`}
          hint={`${open.length} fatura(s) em aberto · ${brl(openTotal)}`}
          icon={<Receipt className="h-4 w-4" />}
        />
      </div>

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

      <Panel title="Extrato de lançamentos">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">Cliente</Label>
              <Select value={clientFilter} onValueChange={setClientFilter}>
                <SelectTrigger className="h-8 w-56 bg-field text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os clientes ({invoices.length})</SelectItem>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.full_name || c.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={typeFilter === "all" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => setTypeFilter("all")}
              >
                Todas
              </Button>
              <Button
                size="sm"
                variant={typeFilter === "income" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => setTypeFilter("income")}
              >
                Entradas
              </Button>
              <Button
                size="sm"
                variant={typeFilter === "expense" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => setTypeFilter("expense")}
              >
                Saídas
              </Button>
            </div>
          </div>

          {clientTotal !== null && (
            <div className="rounded-lg border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs text-primary">
              Total deste cliente: <strong>{brl(clientTotal)}</strong>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr className="border-b border-border">
                <th className="p-3">Data</th>
                <th className="p-3">Tipo</th>
                <th className="p-3">Cliente / descrição</th>
                <th className="p-3">Projeto</th>
                <th className="p-3 text-right">Valor</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    Nenhuma transação encontrada com os filtros selecionados.
                  </td>
                </tr>
              )}
              {filtered.map((inv) => {
                const isExpense = inv.type === "expense";
                const client = clientById.get(clientOf(inv) ?? "");
                const project = inv.project_id ? projectById.get(inv.project_id) : null;
                return (
                  <tr key={inv.id} className="border-b border-border last:border-0">
                    <td className="p-3 text-xs text-muted-foreground">
                      {dayLabel(inv.paid_at ? inv.paid_at.slice(0, 10) : inv.due_date)}
                    </td>
                    <td className="p-3">
                      <Badge
                        variant="outline"
                        className={
                          isExpense
                            ? "gap-1 border-danger/40 text-xs text-danger"
                            : "gap-1 border-success/40 text-xs text-success"
                        }
                      >
                        {isExpense ? (
                          <ArrowDownRight className="h-3 w-3" />
                        ) : (
                          <ArrowUpRight className="h-3 w-3" />
                        )}
                        {isExpense ? "Saída" : "Entrada"}
                      </Badge>
                    </td>
                    <td className="p-3">
                      <p className="font-medium">
                        {client?.full_name || client?.email || (isExpense ? "Despesa Synex" : "Lançamento avulso")}
                      </p>
                      {inv.description && (
                        <p className="text-xs text-muted-foreground italic">{inv.description}</p>
                      )}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{project?.name ?? "—"}</td>
                    <td
                      className={`p-3 text-right font-mono ${isExpense ? "text-danger" : "text-success"}`}
                    >
                      {isExpense ? "-" : "+"} {brl(Number(inv.amount))}
                    </td>
                    <td className="p-3 text-center">
                      <Badge variant={inv.status === "paid" ? "default" : "secondary"} className="text-xs">
                        {inv.status === "paid" ? "Pago" : inv.status === "pending" ? "Pendente" : inv.status}
                      </Badge>
                    </td>
                    <td className="p-3">
                      {isOwner && (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-foreground"
                            title="Editar lançamento"
                            onClick={() => setEditing(inv)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-danger"
                            title="Excluir lançamento"
                            onClick={() => removeEntry(inv.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Dados de pagamento">
        <p className="text-sm text-muted-foreground">
          Chave PIX (e-mail): <span className="font-mono text-foreground">{PIX_KEY}</span> — em
          nome da responsável legal da Synex Digital Presence.
        </p>
      </Panel>

      <ManualEntryDialog
        open={entryOpen}
        onOpenChange={setEntryOpen}
        clients={clients}
        projects={projects}
        onSaved={refresh}
      />

      {editing && (
        <EditEntryDialog invoice={editing} onClose={() => setEditing(null)} onSaved={refresh} />
      )}
    </div>
  );
}

function ManualEntryDialog({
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
  const [entryType, setEntryType] = useState<"income" | "expense">("income");
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [amount, setAmount] = useState(0);
  const [dueDate, setDueDate] = useState(() => dateInSaoPaulo());
  const [status, setStatus] = useState<"paid" | "pending">("paid");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const clientProjects = useMemo(() => {
    if (!clientId) return [];
    return projects.filter((p) => p.client_id === clientId);
  }, [clientId, projects]);

  function handleSelectClient(id: string) {
    setClientId(id);
    const related = projects.filter((p) => p.client_id === id);
    setProjectId(related.length === 1 && related[0] ? related[0].id : "");
  }

  async function handleSave() {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");
    if (entryType === "income" && !clientId) return toast.error("Selecione o cliente.");
    if (entryType === "income" && !projectId) return toast.error("Selecione o projeto relacionado.");

    setSaving(true);
    const day = dueDate || dateInSaoPaulo();
    const { error } = await supabase.from("invoices").insert({
      project_id: projectId || null,
      amount,
      due_date: day,
      status,
      paid_at: status === "paid" ? `${day}T12:00:00` : null,
      description: description.trim() || null,
      type: entryType,
    });
    setSaving(false);

    if (error) return toast.error(error.message);

    toast.success(entryType === "expense" ? "Despesa registrada." : "Recebimento registrado.");
    onSaved();
    onOpenChange(false);
    setEntryType("income");
    setClientId("");
    setProjectId("");
    setAmount(0);
    setDescription("");
    setStatus("paid");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Novo lançamento</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Lançamento interno para pagamentos recebidos ou gastos feitos por fora (PIX direto,
            dinheiro, setup avulso). Nenhuma notificação por e-mail ou WhatsApp será disparada.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={entryType === "income" ? "default" : "outline"}
              onClick={() => setEntryType("income")}
            >
              Recebimento
            </Button>
            <Button
              type="button"
              variant={entryType === "expense" ? "destructive" : "outline"}
              onClick={() => setEntryType("expense")}
            >
              Despesa / retirada
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label>Cliente</Label>
            <Select value={clientId} onValueChange={handleSelectClient}>
              <SelectTrigger className="bg-field">
                <SelectValue placeholder={entryType === "expense" ? "Sem cliente (custo interno)" : "Selecione o cliente"} />
              </SelectTrigger>
              <SelectContent>
                {entryType === "expense" && <SelectItem value="__none">Sem cliente</SelectItem>}
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name || c.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {clientId && (
            <div className="space-y-1.5">
              <Label>Projeto relacionado</Label>
              {clientProjects.length === 1 ? (
                <Input
                  value={clientProjects[0]?.name ?? ""}
                  disabled
                  className="bg-muted text-muted-foreground opacity-80"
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
                  placeholder="Cliente sem projetos cadastrados"
                  disabled
                  className="bg-muted text-muted-foreground opacity-70"
                />
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Valor (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              placeholder="R$ 0,00"
              className="bg-field text-base font-semibold"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Descrição / motivo</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                entryType === "expense"
                  ? "Ex: hospedagem, domínio, anúncio…"
                  : "Ex: setup adiantado, serviço avulso…"
              }
              className="bg-field"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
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
              <Select value={status} onValueChange={(v) => setStatus(v as "paid" | "pending")}>
                <SelectTrigger className="bg-field">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="paid">Confirmado (pago)</SelectItem>
                  <SelectItem value="pending">Pendente</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Salvando..." : "Registrar lançamento"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditEntryDialog({
  invoice,
  onClose,
  onSaved,
}: {
  invoice: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState<number>(Number(invoice.amount) || 0);
  const [description, setDescription] = useState<string>(invoice.description ?? "");
  const [dueDate, setDueDate] = useState<string>(
    invoice.due_date ? String(invoice.due_date).slice(0, 10) : dateInSaoPaulo(),
  );
  const [status, setStatus] = useState<string>(invoice.status ?? "pending");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (amount <= 0) return toast.error("Informe um valor maior que zero.");
    const day = dueDate || dateInSaoPaulo();
    setSaving(true);
    const { error } = await supabase
      .from("invoices")
      .update({
        amount,
        description: description.trim() || null,
        due_date: day,
        status,
        paid_at: status === "paid" ? `${day}T12:00:00` : null,
      })
      .eq("id", invoice.id);
    setSaving(false);

    if (error) return toast.error(error.message);
    toast.success("Lançamento atualizado.");
    onSaved();
    onClose();
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="border-border bg-card sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar lançamento</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Ajuste valor, data, status ou a descrição deste registro do extrato.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Valor (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              placeholder="R$ 0,00"
              className="bg-field text-base font-semibold"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Descrição / motivo</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="bg-field"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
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
                  <SelectItem value="canceled">Cancelado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Salvando..." : "Salvar alterações"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
