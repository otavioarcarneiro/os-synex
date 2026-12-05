import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, FolderKanban, TrendingUp, Users, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { monthlyFee, brl } from "@/lib/pricing";
import { Panel, StatCard, UptimeLight } from "@/components/synex/ui-bits";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/app/")({
  head: () => ({
    meta: [
      { title: "Dashboard — Synex OS" },
      { name: "description", content: "Visão geral da operação Synex." },
      { property: "og:title", content: "Dashboard — Synex OS" },
      { property: "og:description", content: "Visão geral da operação Synex." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

function monthKeyOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = String(value);
  const date = raw.length <= 10 ? new Date(`${raw}T12:00:00`) : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function Dashboard() {
  const { data: me } = useMe();
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  const { data } = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const [projects, invoices, clients, settings] = await Promise.all([
        supabase
          .from("projects")
          .select("id, name, kind, url, uptime_status, billing_enabled, contract_start, client_id, setup_price, created_at"),
        supabase.from("invoices").select("id, amount, status, due_date, paid_at, created_at, type" as any),
        supabase.from("user_roles").select("user_id").eq("role", "client"),
        supabase
          .from("system_settings")
          .select("finance_adjustment_total, finance_adjustment_mrr, finance_adjustment_balance" as any)
          .eq("id", 1)
          .maybeSingle(),
      ]);
      return {
        projects: projects.data ?? [],
        invoices: (invoices.data ?? []) as any[],
        clients: clients.data?.length ?? 0,
        settings: settings.data as any,
      };
    },
  });

  const projects = data?.projects ?? [];
  const autoMrr = projects
    .filter((p) => p.billing_enabled)
    .reduce((s, p) => s + monthlyFee(p.contract_start), 0);
  const mrr = Math.max(0, autoMrr + Number(data?.settings?.finance_adjustment_mrr || 0));

  // Entradas pagas (recebimentos e setups, excluindo saídas)
  const paidInvoices = (data?.invoices ?? [])
    .filter((i: any) => i.status === "paid" && i.type !== "expense")
    .reduce((s, i) => s + Number(i.amount), 0);
  const paidSetups = projects.reduce((s, p) => s + Number(p.setup_price || 0), 0);
  const autoReceived = paidInvoices + paidSetups;
  const paid = Math.max(0, autoReceived + Number(data?.settings?.finance_adjustment_total || 0));

  // Saídas / Despesas pagas
  const expensesPaid = (data?.invoices ?? [])
    .filter((i: any) => i.status === "paid" && i.type === "expense")
    .reduce((s, i) => s + Number(i.amount), 0);

  // Saldo Synex (Líquido: Entradas - Saídas + Ajuste direto)
  const autoBalance = autoReceived - expensesPaid;
  const synexBalance = autoBalance + Number(data?.settings?.finance_adjustment_balance || 0);

  const pending = (data?.invoices ?? []).filter((i: any) => i.status === "pending" && i.type !== "expense");
  const sites = projects.filter((p) => p.kind === "site");
  const showMoney = me?.primaryRole === "owner" || me?.primaryRole === "partner";
  const first = me?.full_name?.split(" ")[0];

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
    const paidList = (data?.invoices ?? []).filter(
      (inv: any) =>
        inv.status === "paid" &&
        inv.type !== "expense" &&
        monthKeyOf(inv.paid_at ?? inv.due_date ?? inv.created_at) === selectedMonth,
    );
    const setups = started.reduce((sum: number, p: any) => sum + Number(p.setup_price ?? 0), 0);
    const faturas = paidList.reduce((sum: number, inv: any) => sum + Number(inv.amount ?? 0), 0);
    return { started: started.length, setups, faturas, total: setups + faturas };
  }, [projects, data?.invoices, selectedMonth]);

  return (
    <div className="space-y-6">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold md:text-4xl">Olá{first ? `, ${first}` : ""}</h1>
        <p className="mt-3 text-base text-muted-foreground md:text-lg">Visão geral da operação Synex.</p>
      </div>

      {sites.filter((s) => s.uptime_status === "down").map((s) => (
        <div
          key={s.id}
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-danger bg-danger/15 p-4 text-danger"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 animate-pulse" />
          <div>
            <p className="font-semibold">Incidente: o site {s.name} caiu</p>
            <p className="text-sm text-foreground/80">{s.url ?? "Site"} está fora do ar e precisa de atenção.</p>
          </div>
        </div>
      ))}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Clientes" value={data?.clients ?? "—"} icon={<Users className="h-4 w-4" />} />
        <StatCard
          label="Projetos ativos"
          value={projects.length}
          hint={`${sites.length} sites · ${projects.length - sites.length} Instagram`}
          icon={<FolderKanban className="h-4 w-4" />}
        />
        {showMoney ? (
          <>
            <StatCard
              label="Saldo Synex"
              value={brl(synexBalance)}
              hint="Líquido disponível"
              icon={<Wallet className="h-4 w-4" />}
            />
            <StatCard
              label="Recorrência mensal"
              value={brl(mrr)}
              hint="Cobrança ativa"
              icon={<Wallet className="h-4 w-4" />}
            />
            <StatCard
              label="Faturamento recebido"
              value={brl(paid)}
              hint={`${pending.length} fatura(s) em aberto`}
              icon={<Wallet className="h-4 w-4" />}
            />
          </>
        ) : (
          <StatCard
            label="Sites online"
            value={`${sites.filter((s) => s.uptime_status === "online").length}/${sites.length}`}
            icon={<Activity className="h-4 w-4" />}
          />
        )}
      </div>

      {showMoney && (
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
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
                <SelectTrigger className="h-9 bg-field text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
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

      {me?.department !== "juridico" && (
        <Panel title="Monitor de sites">
          {sites.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum site cadastrado ainda.</p>
          ) : (
            <ul className="divide-y divide-border">
              {sites.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-3 text-sm">
                  <div>
                    <p className="font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground">{s.url}</p>
                  </div>
                  <UptimeLight status={s.uptime_status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
