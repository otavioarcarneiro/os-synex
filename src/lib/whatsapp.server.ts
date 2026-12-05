// Módulo oficial de envio de mensagens do WhatsApp via Lovable Connector Gateway.
// Conecta com a conta comercial Synex (+55 11 92483-2275).
const GATEWAY_URL = "https://connector-gateway.lovable.dev/whatsapp";
const OWNER_PHONE = "5511974927803"; // Seu número pessoal

function sanitizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("55") ? digits : `55${digits}`;
}

function nowBR(): string {
  return new Date().toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).replace(",", " -");
}

// Envio autenticado para o Gateway
async function sendWhatsApp(body: Record<string, unknown>): Promise<boolean> {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const whatsappKey = process.env["WHATSAPP_API_KEY"];

  if (!lovableKey || !whatsappKey) {
    console.error("[whatsapp] Chaves de API não configuradas no ambiente do servidor.");
    return false;
  }

  try {
    const res = await fetch(`${GATEWAY_URL}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": whatsappKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        ...body,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      console.error(`[whatsapp] Erro no envio (${res.status}): ${err}`);
      return false;
    }

    return true;
  } catch (error) {
    console.error("[whatsapp] Falha na requisição:", error);
    return false;
  }
}

/**
 * 1. Notifica o WhatsApp pessoal do Proprietário (11 97492-7803)
 * Usado para: Queda de Uptime, Retorno de Site, Bloqueio de Segurança e Cópias de Ações.
 */
export async function notifyOwnerWhatsApp(assunto: string, detalhes: string) {
  try {
    await sendWhatsApp({
      to: OWNER_PHONE,
      type: "template",
      template: {
        name: "synex_alerta_sistema",
        language: { code: "pt_BR" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: assunto },
              { type: "text", text: detalhes },
              { type: "text", text: nowBR() },
            ],
          },
        ],
      },
    });
  } catch (e) {
    console.error("[whatsapp] Não foi possível alertar o proprietário:", e);
  }
}

/**
 * 2. Envia Fatura com botão PIX para o WhatsApp do Cliente
 * E dispara automaticamente a cópia de confirmação para o proprietário.
 */
export async function sendInvoiceWhatsApp(params: {
  phone: string;
  clientName: string;
  projectName: string;
  amountFormatted: string;
  dueDateFormatted: string;
}) {
  const recipient = sanitizePhone(params.phone);
  if (recipient.length < 12) {
    console.warn(`[whatsapp] Número inválido ou muito curto: ${params.phone}`);
    return false;
  }

  try {
    const success = await sendWhatsApp({
      to: recipient,
      type: "template",
      template: {
        name: "fatura_do_cliente_com_pix_copia_e_cola",
        language: { code: "pt_BR" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: params.clientName },
              { type: "text", text: params.projectName },
              { type: "text", text: params.amountFormatted },
              { type: "text", text: params.dueDateFormatted },
              { type: "text", text: nowBR() },
            ],
          },
        ],
      },
    });

    // Se a fatura foi enviada, avisa você no WhatsApp:
    if (success) {
      await notifyOwnerWhatsApp(
        "Notificação enviada",
        `Uma fatura de ${params.amountFormatted} foi enviada para ${params.clientName}`
      );
    }

    return success;
  } catch (e) {
    console.error("[whatsapp] Falha ao enviar fatura no WhatsApp:", e);
    return false;
  }
}
