import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Receipt } from "lucide-react";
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

function Finance() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const isOwner = me?.primaryRole === "owner";
  const [sendingReminder, setSendingReminder] = useState<string | null>(null);
  const [sendingClient, setSendingClient] = useState<string | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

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
          .select("id,project_id,amount,due_date,status,paid_at,sent_at")
          .order("due_date", { ascending: false }),
        supabase
          .from("projects")
          .select("id,name,kind,client_id,billing_enabled,contract_start,setup_price"),
        supabase
          .from("system_settings")
          .select("billing_enabled")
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
        invoices: inv.data ?? [],
        projects,
        clients: clientsResult.data ?? [],
        billingOn: settings.data?.billing_enabled ?? false,
      };
    },
  });

  const invoices = data?.invoices ?? [];
  const projects = data?.projects ?? [];
  const today = dateInSaoPaulo();

  const mrr = projects
    .filter((project) => project.billing_enabled)
    .reduce((sum, project) => sum + monthlyFee(project.contract_start), 0);

  // Total recebido: Faturas pagas + setups cadastrados nos projetos
  const invoicesReceived = invoices
    .filter((invoice) => invoice.status === "paid")
    .reduce((sum, invoice) => sum + Number(invoice.amount), 0);
  const setupsTotal = projects.reduce((sum, project) => sum + Number(project.setup_price || 0), 0);
  const received = invoicesReceived + setupsTotal;

  const open = invoices.filter((invoice) => invoice.status === "pending");
  const rows = useMemo(
    () => buildClientRows(data?.clients ?? [], projects, invoices, today),
    [data, projects, invoices, today],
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

      <div className="grid gap-4 sm:grid-cols-3">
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

      <ManualReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        clients={data?.clients ?? []}
        projects={projects}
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
  const [dueDate, setDueDate] = useState(() => dateInSaoPaulo());
  const [saving, setSaving] = useState(false);

  // Filtra os projetos vinculados ao cliente selecionado
  const clientProjects = useMemo(() => {
    if (!clientId) return [];
    return projects.filter((p) => p.client_id === clientId);
  }, [clientId, projects]);

  // Se o cliente tem apenas 1 projeto, trava nele automaticamente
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
      const { error } = await supabase.from("invoices").insert({
        project_id: projectId,
        amount: amount,
        due_date: dueDate || dateInSaoPaulo(),
        status: "paid",
        paid_at: nowIso,
      });

      if (error) throw error;

      toast.success("Recebimento registrado com sucesso!");
      onSaved();
      onOpenChange(false);
      setClientId("");
      setProjectId("");
      setAmount(0);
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
          {/* 1. Cliente */}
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

          {/* 2. Projeto Relacionado */}
          <div className="space-y-1.5">
            <Label>Projeto relacionado</Label>
            {clientProjects.length === 1 ? (
              // 1 Projeto: travado e em cinza
              <Input
                value={clientProjects[0]?.name ?? ""}
                disabled
                className="bg-muted text-muted-foreground opacity-80 cursor-not-allowed"
              />
            ) : clientProjects.length > 1 ? (
              // 2+ Projetos: seleção aberta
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
              // Sem projeto ou sem cliente selecionado
              <Input
                placeholder={clientId ? "Cliente sem projetos cadastrados" : "Selecione o cliente primeiro"}
                disabled
                className="bg-muted text-muted-foreground opacity-70 cursor-not-allowed"
              />
            )}
          </div>

          {/* 3. Valor em Reais (Máscara Dinâmica) */}
          <div className="space-y-1.5">
            <Label>Valor recebido (R$)</Label>
            <CurrencyInput
              value={amount}
              onChange={setAmount}
              className="bg-field text-base font-semibold"
              placeholder="R$ 0,00"
            />
          </div>

          {/* 4. Data do Recebimento */}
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
