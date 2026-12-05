import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, FolderKanban, Users, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { monthlyFee, brl } from "@/lib/pricing";
import { Panel, StatCard, UptimeLight } from "@/components/synex/ui-bits";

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

function Dashboard() {
  const { data: me } = useMe();
  const { data } = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const [projects, invoices, clients, settings] = await Promise.all([
        supabase
          .from("projects")
          .select("id, name, kind, url, uptime_status, billing_enabled, contract_start, client_id, setup_price"),
        supabase.from("invoices").select("amount, status, due_date, type" as any),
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
