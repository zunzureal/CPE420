import { Elysia, t } from 'elysia';
import { cors } from '@elysiajs/cors';
import { node } from '@elysiajs/node';
import OpenAI from 'openai';
import jwt from 'jsonwebtoken';
import { Resend } from 'resend';
import { assertConfig, config } from './config.js';
import { supabase } from './supabase.js';

assertConfig();

const ai = config.typhoonApiKey
  ? new OpenAI({
      apiKey: config.typhoonApiKey,
      baseURL: config.typhoonBaseUrl,
    })
  : null;

const resend = config.resendApiKey ? new Resend(config.resendApiKey) : null;

function createIcsFile(params: {
  summary: string;
  description: string;
  location: string;
  startTime: string;
  endTime: string;
  organizerEmail: string;
  attendeeEmail?: string;
}) {
  const formatIcsDate = (date: Date) => {
    return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  };

  const start = new Date(params.startTime);
  const end = new Date(params.endTime);

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID://Booking System//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `DTSTART:${formatIcsDate(start)}`,
    `DTEND:${formatIcsDate(end)}`,
    `DTSTAMP:${formatIcsDate(new Date())}`,
    `ORGANIZER:mailto:${params.organizerEmail}`,
    params.attendeeEmail ? `ATTENDEE:mailto:${params.attendeeEmail}` : '',
    `SUMMARY:${params.summary}`,
    `DESCRIPTION:${params.description.replace(/\n/g, '\\n')}`,
    `LOCATION:${params.location}`,
    'STATUS:CONFIRMED',
    'SEQUENCE:0',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean).join('\r\n');

  return Buffer.from(icsContent).toString('base64');
}

async function sendSalesAssignmentEmail(params: {
  to: string;
  salesName: string;
  customerName: string;
  appointmentId: string;
  slotTime: string;
  startsAt: string;
  endsAt: string;
  trackingUrl: string;
}) {
  if (!resend) {
    console.error('❌ Resend not configured for sales email! EMAIL_FROM or RESEND_API_KEY missing');
    return;
  }

  try {
    console.log(`📧 Attempting to send sales assignment email to ${params.to} from ${config.emailFrom}...`);
    
    const icsAttachment = createIcsFile({
      summary: `นัดหมายกับลูกค้า: ${params.customerName}`,
      description: `การนัดหมายปรึกษาทีมขาย\\n\\nลูกค้า: ${params.customerName}\\nหมายเลขการจอง: ${params.appointmentId}\\n\\nติดตามสถานะ: ${params.trackingUrl}`,
      location: 'Online Meeting',
      startTime: params.startsAt,
      endTime: params.endsAt,
      organizerEmail: config.emailFrom,
      attendeeEmail: params.to,
    });

    const result = await resend.emails.send({
      from: config.emailFrom,
      to: params.to,
      subject: '📋 คุณได้รับมอบหมายนัดหมายใหม่',
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #3b82f6;">📋 มอบหมายนัดหมายใหม่</h2>
          <p>สวัสดี ${params.salesName}</p>
          <p>คุณได้รับมอบหมายให้ดูแลนัดหมายกับลูกค้า</p>
          
          <div style="background: #f3f4f6; border-radius: 8px; padding: 20px; margin: 20px 0;">
            <p style="margin: 8px 0;"><strong>👤 ลูกค้า:</strong> ${params.customerName}</p>
            <p style="margin: 8px 0;"><strong>📅 วันและเวลา:</strong> ${params.slotTime}</p>
            <p style="margin: 8px 0;"><strong>🆔 หมายเลขการจอง:</strong> <code>${params.appointmentId}</code></p>
          </div>

          <p>ไฟล์ .ics สำหรับเพิ่มเข้า Google Calendar แนบมาด้วยอีเมลนี้</p>
          
          <div style="margin: 30px 0; text-align: center;">
            <a href="${params.trackingUrl}" 
               style="background: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
              🔗 ดูรายละเอียดนัดหมาย
            </a>
          </div>

          <p style="color: #6b7280; font-size: 14px;">
            กรุณาติดต่อลูกค้าตามเวลานัดหมาย
          </p>
        </div>
      `,
      attachments: [
        {
          filename: 'appointment.ics',
          content: icsAttachment,
        },
      ],
    });

    if (result.error) {
      console.error(`❌ Resend API Error sending to ${params.to}: ${result.error.message}`);
    } else {
      console.log(`✅ Sales assignment email sent to ${params.to} (ID: ${result.data?.id})`);
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error(`❌ Failed to send sales email to ${params.to}: ${errorMsg}`);
    console.error('   Stack:', error instanceof Error ? error.stack : 'N/A');
  }
}

async function sendBookingEmail(params: {
  to: string;
  customerName: string;
  appointmentId: string;
  slotTime: string;
  trackingUrl: string;
  startsAt: string;
  endsAt: string;
}) {
  if (!resend) {
    console.error('❌ Resend not configured! EMAIL_FROM or RESEND_API_KEY missing');
    console.error(`   EMAIL_FROM: ${config.emailFrom}`);
    console.error(`   RESEND_API_KEY: ${config.resendApiKey ? '✓ SET' : '✗ MISSING'}`);
    return;
  }

  try {
    console.log(`📧 Attempting to send email to ${params.to} from ${config.emailFrom}...`);
    
    const icsAttachment = createIcsFile({
      summary: `นัดหมายกับทีมขาย`,
      description: `การนัดหมายปรึกษาทีมขาย\n\nหมายเลขการจอง: ${params.appointmentId}\n\nติดตามสถานะ: ${params.trackingUrl}`,
      location: 'Online Meeting',
      startTime: params.startsAt,
      endTime: params.endsAt,
      organizerEmail: config.emailFrom,
      attendeeEmail: params.to,
    });

    const result = await resend.emails.send({
      from: config.emailFrom,
      to: params.to,
      subject: '✅ ยืนยันการจองสำเร็จ',
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #10b981;">✅ จองคิวเรียบร้อยแล้ว!</h2>
          <p>สวัสดีคุณ ${params.customerName}</p>
          <p>ขอบคุณที่ได้จองคิวปรึกษากับทีมขายของเรา</p>
          
          <div style="background: #f3f4f6; border-radius: 8px; padding: 20px; margin: 20px 0;">
            <p style="margin: 8px 0;"><strong>📅 วันและเวลา:</strong> ${params.slotTime}</p>
            <p style="margin: 8px 0;"><strong>🆔 หมายเลขการจอง:</strong> <code>${params.appointmentId}</code></p>
          </div>

          <p>ทีมขายของเราจะติดต่อคุณตามคิวที่จองไว้</p>
          <p>ไฟล์ .ics สำหรับเพิ่มเข้า Google Calendar แนบมาด้วยอีเมลนี้</p>
          
          <div style="margin: 30px 0; text-align: center;">
            <a href="${params.trackingUrl}" 
               style="background: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
              🔗 ติดตามสถานะการจอง
            </a>
          </div>

          <p style="color: #6b7280; font-size: 14px;">
            หากต้องการเปลี่ยนแปลงหรือยกเลิกการจอง กรุณาติดต่อทีมงานของเรา
          </p>
        </div>
      `,
      attachments: [
        {
          filename: 'appointment.ics',
          content: icsAttachment,
        },
      ],
    });

    if (result.error) {
      console.error(`❌ Resend API Error: ${result.error.message}`);
    } else {
      console.log(`✅ Email sent successfully to ${params.to} (ID: ${result.data?.id})`);
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error(`❌ Failed to send email to ${params.to}: ${errorMsg}`);
    console.error('   Stack:', error instanceof Error ? error.stack : 'N/A');
  }
}

const systemPrompt =
  'You are Typhoon, a helpful service-booking assistant for website hosting. Be clear, concise, and honest. ' +
  'Answer in the same language as the customer. Focus on website hosting service details, packages, pricing, booking flow, and schedule availability. ' +
  'IMPORTANT: Bookings are available ONLY on weekdays (Monday-Friday) during working hours 09:00-17:00. Never suggest times outside this range. ' +
  'For booking requests, propose available time slots in a compact table and guide users to choose one slot. ' +
  'Use only provided context for availability facts. If information is missing, say it directly and suggest asking sales support.';

// Enhanced system prompt for sales follow-ups
const salesFollowUpPrompt =
  'You are a caring sales representative helping to follow up with a customer about their appointment. ' +
  'Be friendly, professional, and focus on ensuring the customer feels valued. ' +
  'Confirm appointment details and ask if they have any questions. ' +
  'Respond in the same language as the customer (Thai or English).';

// Message when no slots are available
const noSlotsAvailableMessage =
  'ขออภัยอย่างยิ่งครับ ขณะนี้ไม่มีช่วงเวลาว่างสำหรับการนัดหมายคำปรึกษาขาย 30 นาทีในช่วงเวลาทำการ (จันทร์–ศุกร์ เวลา 09:00–17:00) ' +
  'หากต้องการจอง โปรดตรวจสอบใหม่อีกครั้งในภายหลัง หรือติดต่อทีมขายโดยตรงผ่านช่องทาง sales@typhoonhosting.com เพื่อขอความช่วยเหลือเพิ่มเติมครับ';

function isBookingIntent(message: string) {
  return /(book|booking|reserve|appointment|schedule|จอง|นัด|คิว|เวลา)/i.test(message);
}

function isImportantQuestion(message: string): boolean {
  // Detect important customer questions that sales should review
  const importantPatterns = [
    // Pricing related
    /(ราคา|เท่าไหร่|กี่บาท|ค่าใช้จ่าย|ต้นทุน|cost|price|pricing|how much)/i,
    // Feature/specification questions
    /(feature|ฟีเจอร์|คุณสมบัติ|specification|spec|รายละเอียด|มีอะไรบ้าง|รองรับ|support)/i,
    // Technical questions
    /(performance|ประสิทธิภาพ|เร็ว|ช้า|speed|uptime|availability|bandwidth|storage|cpu|ram|disk)/i,
    // Concerns/problems
    /(ปัญหา|กังวล|เสี่ยง|concern|problem|issue|worry|risk|secure|security|ปลอดภัย)/i,
    // Requirements
    /(ต้องการ|requirement|need|จำเป็น|ขอ|can it|สามารถ|ได้ไหม)/i,
    // Comparison
    /(เทียบ|แตกต่าง|compare|difference|versus|vs|ดีกว่า|better)/i,
    // Migration/setup
    /(ย้าย|migrate|migration|setup|install|ติดตั้ง|เริ่มต้น|เปลี่ยน)/i,
  ];
  
  return importantPatterns.some(pattern => pattern.test(message));
}

// Send appointment reminder email 24 hours before
async function sendAppointmentReminder(params: {
  to: string;
  customerName: string;
  appointmentId: string;
  slotTime: string;
  startsAt: string;
  endsAt: string;
  trackingUrl: string;
  salesName?: string;
}) {
  if (!resend) {
    console.warn('Resend not configured, skipping reminder email');
    return;
  }

  try {
    await resend.emails.send({
      from: config.emailFrom,
      to: params.to,
      subject: '⏰ เตือนการนัดหมายของคุณ - พรุ่งนี้',
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #f59e0b;">⏰ เตือนการนัดหมายของคุณ</h2>
          <p>สวัสดีคุณ ${params.customerName}</p>
          <p>ขอเตือนว่าคุณมีการนัดหมายกับทีมขายของเรา พรุ่งนี้</p>
          
          <div style="background: #fef3c7; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #f59e0b;">
            <p style="margin: 8px 0;"><strong>📅 วันและเวลา:</strong> ${params.slotTime}</p>
            ${params.salesName ? `<p style="margin: 8px 0;"><strong>👤 ติดต่อกับ:</strong> ${params.salesName}</p>` : ''}
            <p style="margin: 8px 0;"><strong>🆔 หมายเลขการจอง:</strong> <code>${params.appointmentId}</code></p>
          </div>

          <div style="margin: 30px 0; text-align: center;">
            <a href="${params.trackingUrl}" 
               style="background: #f59e0b; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
              🔗 ดูรายละเอียด
            </a>
          </div>

          <p style="color: #6b7280; font-size: 14px;">
            หากต้องการเปลี่ยนแปลงเวลา กรุณากดลิงก์ด้านบนเพื่อติดต่อเรา
          </p>
        </div>
      `,
    });
    console.log(`⏰ Appointment reminder sent to ${params.to}`);
  } catch (error) {
    console.error('Failed to send reminder email:', error);
  }
}

// Send appointment completion email with summary
async function sendAppointmentCompletionEmail(params: {
  to: string;
  customerName: string;
  appointmentId: string;
  salesName: string;
  summary: string;
  nextSteps?: string;
  trackingUrl: string;
}) {
  if (!resend) {
    console.warn('Resend not configured, skipping completion email');
    return;
  }

  try {
    await resend.emails.send({
      from: config.emailFrom,
      to: params.to,
      subject: '✅ ขอบคุณที่ได้ปรึกษาประทับใจ',
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #10b981;">✅ ขอบคุณที่ได้ปรึกษา</h2>
          <p>สวัสดีคุณ ${params.customerName}</p>
          <p>ขอบคุณที่ได้บ้านครอบครัวทีมของเราวันนี้ด้วย</p>
          
          <div style="background: #ecfdf5; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #10b981;">
            <p style="margin: 8px 0;"><strong>👤 ติดต่อกับ:</strong> ${params.salesName}</p>
            <p style="margin: 8px 0;"><strong>🆔 หมายเลขการจอง:</strong> <code>${params.appointmentId}</code></p>
            <p style="margin: 12px 0; padding-top: 12px; border-top: 1px solid #d1fae5;">
              <strong>📝 สรุป:</strong><br/>
              ${params.summary.replace(/\n/g, '<br/>')}
            </p>
            ${params.nextSteps ? `<p style="margin: 8px 0; padding-top: 12px;"><strong>📋 ขั้นตอนถัดไป:</strong><br/>${params.nextSteps.replace(/\n/g, '<br/>')}</p>` : ''}
          </div>

          <div style="margin: 30px 0; text-align: center;">
            <a href="${params.trackingUrl}" 
               style="background: #10b981; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
              🔗 ดูรายละเอียด
            </a>
          </div>

          <p style="color: #6b7280; font-size: 14px;">
            หากมีคำถามอื่นๆ โปรดติดต่อทีมขายของเรา
          </p>
        </div>
      `,
    });
    console.log(`✅ Completion email sent to ${params.to}`);
  } catch (error) {
    console.error('Failed to send completion email:', error);
  }
}

function formatSlotLabel(startsAt: string, endsAt: string) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);

  const date = start.toLocaleDateString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const startTime = start.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const endTime = end.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

  return `${date} ${startTime} - ${endTime}`;
}

async function createBookingFromSlot(input: {
  sessionId: string;
  slotId: string;
  customerName: string;
  customerEmail?: string;
  serviceType: string;
}) {
  const { data: slot } = await supabase
    .from('booking_slots')
    .select('id, starts_at, ends_at, is_available')
    .eq('id', input.slotId)
    .maybeSingle();

  if (!slot || !slot.is_available) {
    return { error: 'Selected slot is no longer available' } as const;
  }

  const { error: slotUpdateError } = await supabase
    .from('booking_slots')
    .update({ is_available: false })
    .eq('id', input.slotId)
    .eq('is_available', true);

  if (slotUpdateError) throw slotUpdateError;

  const { data: appointment, error: appointmentError } = await supabase
    .from('appointments')
    .insert({
      session_id: input.sessionId,
      slot_id: input.slotId,
      customer_name: input.customerName,
      customer_email: input.customerEmail || null,
      service_type: input.serviceType,
      note: '',
      status: 'booked',
    })
    .select('id')
    .single();

  if (appointmentError) throw appointmentError;

  // Auto-assign sales user for bookings (regardless of online status)
  const { data: salesData } = await supabase.rpc('get_next_sales_for_booking');
  console.log(`📊 Sales data returned: ${salesData?.length || 0} users`);
  
  if (salesData && salesData.length > 0) {
    const sales = salesData[0];
    console.log(`👤 Assigning to sales: ${sales.sales_name} (ID: ${sales.sales_id})`);
    
    const { data: sessionData } = await supabase
      .from('chat_sessions')
      .select('assigned_sales_id, status')
      .eq('id', input.sessionId)
      .maybeSingle();

    console.log(`🔍 Session data - assigned_sales_id: ${sessionData?.assigned_sales_id || 'none'}`);

    // Only assign if not already assigned
    if (sessionData && !sessionData.assigned_sales_id) {
      await supabase
        .from('chat_sessions')
        .update({ status: 'assigned', assigned_sales_id: sales.sales_id, updated_at: new Date().toISOString() })
        .eq('id', input.sessionId);
      
      await supabase.from('chat_messages').insert({
        session_id: input.sessionId,
        sender: 'sales',
        author_name: sales.sales_name,
        message: `${sales.sales_name} ได้รับมอบหมายให้ดูแลนัดหมายนี้`,
        is_important: false,
      });

      // Send email to assigned sales user with calendar invite
      // Note: If sales and customer use the same email, send to customer email
      const salesEmailTarget = input.customerEmail || (await supabase
        .from('sales_users')
        .select('email')
        .eq('id', sales.sales_id)
        .maybeSingle()
      ).data?.email;

      console.log(`📧 Sales email target: ${salesEmailTarget}`);

      if (salesEmailTarget) {
        const trackingUrl = `${config.frontendUrl}/appointment/${appointment.id}`;
        void sendSalesAssignmentEmail({
          to: salesEmailTarget,
          salesName: sales.sales_name,
          customerName: input.customerName,
          appointmentId: appointment.id,
          slotTime: formatSlotLabel(slot.starts_at, slot.ends_at),
          startsAt: slot.starts_at,
          endsAt: slot.ends_at,
          trackingUrl,
        });
      } else {
        console.warn(`⚠️ No sales email target found!`);
      }
    } else {
      console.log(`ℹ️ Session already assigned to sales, skipping reassignment`);
    }
  } else {
    console.warn(`⚠️ No sales users available for assignment`);
  }

  const trackingUrl = `${config.frontendUrl}/appointment/${appointment.id}`;
  const confirmation = `✅ จองคิวเรียบร้อยแล้ว\n\n📅 ${formatSlotLabel(slot.starts_at, slot.ends_at)}\n\nทีม sales จะติดต่อกลับตามคิวนี้\n\n🔗 ติดตามสถานะ: ${trackingUrl}`;
  await supabase.from('chat_messages').insert({
    session_id: input.sessionId,
    sender: 'ai',
    author_name: 'AI Assistant',
    message: confirmation,
    is_important: false,
  });

  // Send confirmation email if customer email provided
  if (input.customerEmail) {
    void sendBookingEmail({
      to: input.customerEmail,
      customerName: input.customerName,
      appointmentId: appointment.id,
      slotTime: formatSlotLabel(slot.starts_at, slot.ends_at),
      trackingUrl,
      startsAt: slot.starts_at,
      endsAt: slot.ends_at,
    });
  }

  return { 
    ok: true, 
    appointmentId: appointment.id, 
    message: confirmation, 
    trackingUrl,
    customerEmail: input.customerEmail,
    slotTime: formatSlotLabel(slot.starts_at, slot.ends_at),
  } as const;
}

const app = new Elysia({ adapter: node() })
  .use(cors({ origin: true, credentials: true }))
  .get('/health', () => ({ ok: true }))
  .get('/api/stocks', async () => {
    const { data, error } = await supabase.from('products').select('*').order('updated_at', { ascending: false });
    if (error) throw error;
    return data;
  })
  .post('/api/chat', async ({ body, set }) => {
    try {
      let sessionId = body.sessionId;
      if (!sessionId) {
        const { data, error } = await supabase
          .from('chat_sessions')
          .insert({ customer_name: body.customerName, page: body.page, status: 'open' })
          .select('id')
          .single();
        if (error) throw error;
        sessionId = data.id;

        // Auto-assign sales user
        const { data: salesData } = await supabase.rpc('get_next_available_sales');
        if (salesData && salesData.length > 0) {
          const sales = salesData[0];
          await supabase
            .from('chat_sessions')
            .update({ status: 'assigned', assigned_sales_id: sales.sales_id, updated_at: new Date().toISOString() })
            .eq('id', sessionId);
          
          await supabase.from('chat_messages').insert({
            session_id: sessionId,
            sender: 'sales',
            author_name: sales.sales_name,
            message: `${sales.sales_name} เข้าร่วมแชท`,
            is_important: false,
          });
        }
      }

      const isImportant = isImportantQuestion(body.message);
      
      await supabase.from('chat_messages').insert({
        session_id: sessionId,
        sender: 'customer',
        author_name: body.customerName,
        message: body.message,
        is_important: isImportant,
      });

      const { data: rawSlots } = await supabase
        .from('booking_slots')
        .select('id, service_type, starts_at, ends_at')
        .eq('service_type', 'sales-consult')
        .eq('is_available', true)
        .gte('starts_at', new Date().toISOString())
        .order('starts_at', { ascending: true })
        .limit(20);

      const slots = (rawSlots || []).filter((slot) => {
        const d = new Date(slot.starts_at);
        const day = d.getDay();
        if (day === 0 || day === 6) return false;
        const thaiHour = (d.getUTCHours() + 7) % 24;
        return thaiHour >= 9 && thaiHour < 17;
      }).slice(0, 5);

      const slotRows = (slots || []).map((slot, index) => {
        const label = formatSlotLabel(slot.starts_at, slot.ends_at);
        return `${index + 1}. ${label}`;
      });

      const bookingIntent = isBookingIntent(body.message);
      const slotOptions = bookingIntent
        ? (slots || []).map((slot) => ({ id: slot.id, startsAt: slot.starts_at, endsAt: slot.ends_at }))
        : [];

      let reply: string;
      if (bookingIntent && slotRows.length > 0) {
        reply = `ได้เลย นี่คิวว่างสำหรับคุยกับ sales:\n\n${slotRows.join('\n')}\n\nเลือกเวลาจากปุ่มด้านล่าง หรือเลือกวันและเวลาเองจาก calendar`;
      } else if (bookingIntent && slotRows.length === 0) {
        reply = noSlotsAvailableMessage;
      } else {
        reply = 'ยินดีช่วยจองคิวคุยกับ sales แจ้งวันที่หรือช่วงเวลาที่สะดวกได้เลย';
      }

      if (ai) {
        const slotContext = slotRows.length > 0 ? slotRows.join('\n') : 'No slots available';
        const completion = await ai.chat.completions.create({
          model: config.typhoonModel,
          messages: [
            {
              role: 'system',
              content: systemPrompt,
            },
            {
              role: 'user',
              content: `Customer question: ${body.message}\nPage: ${body.page}\nAvailable booking slots (Mon-Fri 09:00-17:00 ONLY, never suggest outside these hours):\n${slotContext}`,
            },
          ],
          temperature: 0.6,
          max_completion_tokens: 512,
          top_p: 0.6,
          frequency_penalty: 0,
        });

        reply = completion.choices[0]?.message?.content?.trim() || reply;
      }

      await supabase.from('chat_messages').insert({
        session_id: sessionId,
        sender: 'ai',
        author_name: 'AI Assistant',
        message: reply,
        is_important: false,
      });

      return { sessionId, reply, slotOptions };
    } catch (error) {
      const dbError = error as { code?: string; message?: string };
      if (dbError.code === '42501') {
        set.status = 500;
        return { error: 'Database permission denied (RLS). Use SUPABASE_SERVICE_ROLE_KEY or add RLS policies for chat tables.' };
      }

      set.status = 500;
      return { error: dbError.message || 'Chat service failed' };
    }
  }, {
    body: t.Object({
      sessionId: t.Optional(t.String()),
      page: t.String(),
      customerName: t.String(),
      message: t.String(),
    }),
  })
  .post('/api/chat/book', async ({ body, set }) => {
    try {
      const result = await createBookingFromSlot({
        sessionId: body.sessionId,
        slotId: body.slotId,
        customerName: body.customerName,
        customerEmail: body.customerEmail,
        serviceType: body.serviceType,
      });

      if ('error' in result) {
        set.status = 400;
        return { error: result.error };
      }

      return result;
    } catch (error) {
      set.status = 500;
      return { error: (error as { message?: string }).message || 'Failed to create booking' };
    }
  }, {
    body: t.Object({
      sessionId: t.String(),
      slotId: t.String(),
      customerName: t.String(),
      customerEmail: t.Optional(t.String()),
      serviceType: t.String(),
    }),
  })
  .post('/api/chat/book-custom', async ({ body, set }) => {
    try {
      const startDate = new Date(body.startsAt);
      if (Number.isNaN(startDate.getTime())) {
        set.status = 400;
        return { error: 'รูปแบบวันที่ไม่ถูกต้อง' };
      }
      
      if (startDate.getTime() <= Date.now()) {
        set.status = 400;
        return { error: 'ไม่สามารถจองเวลาย้อนหลังได้ กรุณาเลือกเวลาในอนาคต' };
      }

      const dayOfWeek = startDate.getDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        set.status = 400;
        return { error: 'จองได้เฉพาะวันจันทร์-ศุกร์เท่านั้น' };
      }

      const thaiHour = (startDate.getUTCHours() + 7) % 24;
      const thaiMinute = startDate.getUTCMinutes();
      
      if (thaiHour < 9 || thaiHour > 16 || (thaiHour === 16 && thaiMinute > 30)) {
        set.status = 400;
        return { error: 'จองได้เฉพาะช่วง 09:00 - 16:30 เท่านั้น (นัดจะสิ้นสุดเวลา 17:00)' };
      }

      const endDate = new Date(startDate.getTime() + 30 * 60 * 1000);
      const startsAt = startDate.toISOString();
      const endsAt = endDate.toISOString();

      let slotId = '';
      const { data: existingSlot } = await supabase
        .from('booking_slots')
        .select('id, is_available')
        .eq('service_type', body.serviceType)
        .eq('starts_at', startsAt)
        .maybeSingle();

      if (existingSlot) {
        if (!existingSlot.is_available) {
          set.status = 400;
          return { error: 'ช่วงเวลานี้ถูกจองแล้ว กรุณาเลือกเวลาอื่น' };
        }
        slotId = existingSlot.id;
      } else {
        const { data: createdSlot, error: createSlotError } = await supabase
          .from('booking_slots')
          .insert({
            service_type: body.serviceType,
            starts_at: startsAt,
            ends_at: endsAt,
            is_available: true,
          })
          .select('id')
          .single();

        if (createSlotError) throw createSlotError;
        slotId = createdSlot.id;
      }

      const result = await createBookingFromSlot({
        sessionId: body.sessionId,
        slotId,
        customerName: body.customerName,
        customerEmail: body.customerEmail,
        serviceType: body.serviceType,
      });

      if ('error' in result) {
        set.status = 400;
        return { error: result.error };
      }

      return result;
    } catch (error) {
      set.status = 500;
      return { error: (error as { message?: string }).message || 'Failed to create custom booking' };
    }
  }, {
    body: t.Object({
      sessionId: t.String(),
      customerName: t.String(),
      customerEmail: t.Optional(t.String()),
      serviceType: t.String(),
      startsAt: t.String(),
    }),
  })
  .get('/api/bookings/booked-times', async ({ query }) => {
    const date = query.date as string;
    if (!date) return [];
    // Convert date to Bangkok timezone range
    // date is in format YYYY-MM-DD
    const dayStart = `${date}T00:00:00+07:00`;
    const dayEnd = `${date}T23:59:59+07:00`;
    const { data, error } = await supabase
      .from('booking_slots')
      .select('starts_at, ends_at')
      .gte('starts_at', dayStart)
      .lte('starts_at', dayEnd)
      .eq('is_available', false);
    if (error) throw error;
    
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    
    const bookedTimes = (data || []).map((slot: { starts_at: string; ends_at: string }) => {
      const startDate = new Date(slot.starts_at);
      const endDate = new Date(slot.ends_at);
      
      return {
        start: formatter.format(startDate),
        end: formatter.format(endDate),
      };
    });
    return bookedTimes;
  })
  .get('/api/appointments/:id', async ({ params, set }) => {
    const { data, error } = await supabase
      .from('appointments')
      .select(`
        id, 
        customer_name, 
        service_type, 
        note, 
        status, 
        created_at, 
        session_id, 
        booking_slots(starts_at, ends_at),
        chat_sessions!inner(assigned_sales_id, sales_users(id, name, email))
      `)
      .eq('id', params.id)
      .maybeSingle();

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch appointment' };
    }

    if (!data) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    const assignedSales = (data as any).chat_sessions?.sales_users || null;

    return {
      ...data,
      assigned_sales: assignedSales,
    };
  })
  .post('/api/appointments/:id/messages', async ({ params, body, set }) => {
    const { data: appointment } = await supabase
      .from('appointments')
      .select('session_id, customer_name')
      .eq('id', params.id)
      .maybeSingle();

    if (!appointment || !appointment.session_id) {
      set.status = 404;
      return { error: 'Appointment or session not found' };
    }

    const isImportant = isImportantQuestion(body.message);
    
    await supabase.from('chat_messages').insert({
      session_id: appointment.session_id,
      sender: 'customer',
      author_name: appointment.customer_name,
      message: body.message,
      is_important: isImportant,
    });

    // Check if AI is enabled for this session
    const { data: session } = await supabase
      .from('chat_sessions')
      .select('ai_enabled')
      .eq('id', appointment.session_id)
      .maybeSingle();

    if (ai && session?.ai_enabled !== false) {
      try {
        const completion = await ai.chat.completions.create({
          model: config.typhoonModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: body.message },
          ],
          temperature: 0.6,
          max_completion_tokens: 512,
          top_p: 0.6,
          frequency_penalty: 0,
        });

        const reply = completion.choices[0]?.message?.content?.trim() || 'ได้รับข้อความแล้ว ทีมขายจะติดต่อกลับเร็วๆ นี้';
        
        await supabase.from('chat_messages').insert({
          session_id: appointment.session_id,
          sender: 'ai',
          author_name: 'AI Assistant',
          message: reply,
          is_important: false,
        });

        return { ok: true, reply };
      } catch (error) {
        return { ok: true, reply: 'ได้รับข้อความแล้ว ทีมขายจะติดต่อกลับเร็วๆ นี้' };
      }
    }

    return { ok: true };
  }, {
    body: t.Object({ message: t.String() }),
  })
  .get('/api/appointments/:id/messages', async ({ params, set }) => {
    const { data: appointment } = await supabase
      .from('appointments')
      .select('session_id')
      .eq('id', params.id)
      .maybeSingle();

    if (!appointment || !appointment.session_id) {
      set.status = 404;
      return { error: 'Appointment or session not found' };
    }

    const { data: messages } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('session_id', appointment.session_id)
      .order('created_at', { ascending: true });

    return messages || [];
  })
  .post('/api/sales/login', async ({ body, set }) => {
    const { data: user } = await supabase
      .from('sales_users')
      .select('id, name, email, password_hash, is_manager')
      .eq('email', body.email)
      .maybeSingle();

    if (!user) {
      set.status = 401;
      return { error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' };
    }

    const { data: passwordCheck } = await supabase.rpc('check_password', {
      user_id: user.id,
      password: body.password,
    });

    if (!passwordCheck) {
      set.status = 401;
      return { error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' };
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name },
      config.jwtSecret,
      { expiresIn: '7d' }
    );

    return {
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        is_manager: user.is_manager || false,
      },
    };
  }, {
    body: t.Object({ email: t.String(), password: t.String() }),
  })
  .get('/api/sales/me', async ({ headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    try {
      const decoded = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
      return { user: decoded };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }
  })
  .get('/api/sales/chats', async ({ headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUserId: string;
    try {
      const decoded = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
      salesUserId = decoded.id;
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    const { data: sessions, error } = await supabase
      .from('chat_sessions')
      .select('*')
      .eq('assigned_sales_id', salesUserId)
      .order('updated_at', { ascending: false })
      .limit(50);
    
    if (error) throw error;
    const ids = (sessions || []).map((s) => s.id);
    const { data: messages } = ids.length
      ? await supabase.from('chat_messages').select('*').in('session_id', ids).order('created_at', { ascending: true })
      : { data: [] as any[] };
    return (sessions || []).map((session) => ({
      ...session,
      messages: (messages || []).filter((m) => m.session_id === session.id),
    }));
  })
  .get('/api/sales/chats/:sessionId/important-questions', async ({ params, headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    try {
      jwt.verify(token, config.jwtSecret);
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    const { data: messages } = await supabase
      .from('chat_messages')
      .select('id, sender, author_name, message, created_at')
      .eq('session_id', params.sessionId)
      .eq('is_important', true)
      .eq('sender', 'customer')
      .order('created_at', { ascending: false });

    return messages || [];
  })
  .get('/api/sales/bookings', async () => {
    const { data, error } = await supabase
      .from('appointments')
      .select('id, customer_name, service_type, note, status, created_at, booking_slots(starts_at, ends_at)')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    return data || [];
  })
  .post('/api/sales/chats/:sessionId/assign', async ({ params, headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    await supabase
      .from('chat_sessions')
      .update({ status: 'assigned', assigned_sales_id: salesUser.id, updated_at: new Date().toISOString() })
      .eq('id', params.sessionId);
    
    await supabase.from('chat_messages').insert({
      session_id: params.sessionId,
      sender: 'sales',
      author_name: salesUser.name,
      message: `${salesUser.name} เข้าร่วมแชท`,
      is_important: false,
    });
    
    return { ok: true };
  })
  .post('/api/sales/chats/:sessionId/messages', async ({ params, body, headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    await supabase.from('chat_messages').insert({
      session_id: params.sessionId,
      sender: 'sales',
      author_name: salesUser.name,
      message: body.message,
      is_important: false,
    });
    return { ok: true };
  }, {
    body: t.Object({ message: t.String() }),
  })
  .post('/api/sales/chats/:sessionId/close', async ({ params, headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    // Get conversation history for AI summary
    const { data: messages } = await supabase
      .from('chat_messages')
      .select('sender, author_name, message, created_at')
      .eq('session_id', params.sessionId)
      .order('created_at', { ascending: true });

    let summary = 'สรุปการสนทนา: ไม่มีข้อมูลเพียงพอในการสรุป';
    
    if (ai && messages && messages.length > 0) {
      try {
        const conversationText = messages
          .map((m) => `${m.sender} (${m.author_name}): ${m.message}`)
          .join('\n');

        const completion = await ai.chat.completions.create({
          model: config.typhoonModel,
          messages: [
            {
              role: 'system',
              content: 'สรุปการสนทนาระหว่างลูกค้ากับทีมขายอย่างกระชับ โดยระบุ:\n1. ประเด็นหลักที่ลูกค้าสนใจหรือปรึกษา\n2. สินค้าหรือบริการที่พูดถึง\n3. ข้อตกลงหรือการดำเนินการที่สำคัญ (ถ้ามี)\n4. สถานะการปิดการขาย (สำเร็จ/ยังไม่ตัดสินใจ/ยกเลิก)\nใช้ภาษาไทยและกระชับไม่เกิน 5 ประโยค',
            },
            {
              role: 'user',
              content: `สรุปการสนทนานี้:\n\n${conversationText}`,
            },
          ],
          temperature: 0.5,
          max_completion_tokens: 512,
        });

        summary = completion.choices[0]?.message?.content?.trim() || summary;
      } catch (error) {
        console.error('AI summary error:', error);
      }
    }

    // Close the session
    await supabase
      .from('chat_sessions')
      .update({ status: 'closed', updated_at: new Date().toISOString() })
      .eq('id', params.sessionId);
    
    // Add summary message
    await supabase.from('chat_messages').insert({
      session_id: params.sessionId,
      sender: 'ai',
      author_name: 'AI Summary',
      message: `📋 ${summary}\n\n---\n✅ การสนทนาถูกปิดโดย ${salesUser.name}`,
      is_important: false,
    });
    
    return { ok: true, summary };
  })
  .patch('/api/sales/chats/:sessionId/ai-toggle', async ({ params, body, headers, set }) => {
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    try {
      jwt.verify(token, config.jwtSecret);
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    await supabase
      .from('chat_sessions')
      .update({ ai_enabled: body.enabled, updated_at: new Date().toISOString() })
      .eq('id', params.sessionId);
    
    return { ok: true, ai_enabled: body.enabled };
  }, {
    body: t.Object({ enabled: t.Boolean() }),
  })
  .patch('/api/sales/stocks/:productId', async ({ params, body }) => {
    await supabase
      .from('products')
      .update({ quantity: body.quantity, updated_at: new Date().toISOString() })
      .eq('id', params.productId);
    return { ok: true };
  }, {
    body: t.Object({ quantity: t.Number() }),
  })
  // ===== ENHANCED APPOINTMENT MANAGEMENT =====
  .get('/api/appointments/:id/details', async ({ params, set }) => {
    // Get comprehensive appointment details for customer tracking
    const { data, error } = await supabase
      .from('appointments')
      .select(`
        id, 
        customer_name,
        customer_email,
        service_type, 
        note, 
        notes,
        status, 
        created_at,
        updated_at,
        session_id, 
        booking_slots(starts_at, ends_at),
        chat_sessions!inner(assigned_sales_id, sales_users(id, name, email))
      `)
      .eq('id', params.id)
      .maybeSingle();

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch appointment details' };
    }

    if (!data) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    const assignedSales = (data as any).chat_sessions?.sales_users || null;

    return {
      ...data,
      assigned_sales: assignedSales,
      time_until_appointment: (data as any).booking_slots?.[0]?.starts_at 
        ? new Date((data as any).booking_slots[0].starts_at).getTime() - Date.now()
        : null,
    };
  })
  .get('/api/appointments/customer/:customerEmail', async ({ params, set }) => {
    // Get all appointments for a customer
    const { data, error } = await supabase
      .from('appointments')
      .select('id, customer_name, service_type, status, created_at, booking_slots(starts_at, ends_at)')
      .eq('customer_email', params.customerEmail)
      .order('created_at', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch customer appointments' };
    }

    return data || [];
  })
  .patch('/api/appointments/:id/status', async ({ params, body, set }) => {
    // Update appointment status with validation
    const validStatuses = ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled', 'rescheduled'];
    
    if (!validStatuses.includes(body.status)) {
      set.status = 400;
      return { error: 'Invalid appointment status' };
    }

    const { data: existing } = await supabase
      .from('appointments')
      .select('id, status')
      .eq('id', params.id)
      .maybeSingle();

    if (!existing) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    const { error } = await supabase
      .from('appointments')
      .update({ 
        status: body.status,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id);

    if (error) {
      set.status = 500;
      return { error: 'Failed to update appointment status' };
    }

    return { ok: true, status: body.status };
  }, {
    body: t.Object({ 
      status: t.String(),
    }),
  })
  .post('/api/appointments/:id/notes', async ({ params, body, set }) => {
    // Sales can add notes to appointments
    const { data: appointment } = await supabase
      .from('appointments')
      .select('notes')
      .eq('id', params.id)
      .maybeSingle();

    if (!appointment) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    const existingNotes = appointment.notes || '';
    const timestamp = new Date().toLocaleString('th-TH');
    const newNote = `[${timestamp}] ${body.note}\n`;
    const updatedNotes = existingNotes + newNote;

    const { error } = await supabase
      .from('appointments')
      .update({ 
        notes: updatedNotes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id);

    if (error) {
      set.status = 500;
      return { error: 'Failed to add note' };
    }

    return { ok: true, notes: updatedNotes };
  }, {
    body: t.Object({ note: t.String() }),
  })
  .get('/api/appointments/:id/notes', async ({ params, set }) => {
    // Get all notes for an appointment
    const { data } = await supabase
      .from('appointments')
      .select('notes')
      .eq('id', params.id)
      .maybeSingle();

    if (!data) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    return { notes: data.notes || 'ไม่มีบันทึกเพิ่มเติม' };
  })
  .post('/api/appointments/:id/reschedule', async ({ params, body, set }) => {
    // Allow rescheduling an appointment
    const { data: appointment } = await supabase
      .from('appointments')
      .select('id, status, slot_id, customer_email, customer_name')
      .eq('id', params.id)
      .maybeSingle();

    if (!appointment) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    // Validate new slot
    const { data: newSlot } = await supabase
      .from('booking_slots')
      .select('id, starts_at, ends_at, is_available')
      .eq('id', body.newSlotId)
      .maybeSingle();

    if (!newSlot || !newSlot.is_available) {
      set.status = 400;
      return { error: 'New time slot is not available' };
    }

    // Mark old slot as available
    await supabase
      .from('booking_slots')
      .update({ is_available: true })
      .eq('id', appointment.slot_id);

    // Mark new slot as unavailable
    await supabase
      .from('booking_slots')
      .update({ is_available: false })
      .eq('id', body.newSlotId);

    // Update appointment
    const { error } = await supabase
      .from('appointments')
      .update({ 
        slot_id: body.newSlotId,
        status: 'rescheduled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id);

    if (error) {
      set.status = 500;
      return { error: 'Failed to reschedule appointment' };
    }

    // Send rescheduling email to customer
    if (appointment.customer_email) {
      void sendBookingEmail({
        to: appointment.customer_email,
        customerName: appointment.customer_name,
        appointmentId: params.id,
        slotTime: formatSlotLabel(newSlot.starts_at, newSlot.ends_at),
        trackingUrl: `${config.frontendUrl}/appointment/${params.id}`,
        startsAt: newSlot.starts_at,
        endsAt: newSlot.ends_at,
      });
    }

    return { ok: true, newSlotTime: formatSlotLabel(newSlot.starts_at, newSlot.ends_at) };
  }, {
    body: t.Object({ newSlotId: t.String() }),
  })
  .post('/api/appointments/:id/complete', async ({ params, body, headers, set }) => {
    // Mark appointment as completed with summary
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    const { data: appointment } = await supabase
      .from('appointments')
      .select('id, customer_name, customer_email, status, notes')
      .eq('id', params.id)
      .maybeSingle();

    if (!appointment) {
      set.status = 404;
      return { error: 'Appointment not found' };
    }

    // Update appointment as completed
    await supabase
      .from('appointments')
      .update({ 
        status: 'completed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id);

    // Add completion note
    const completionNote = `[${new Date().toLocaleString('th-TH')}] ✅ ปิดการนัดหมาย - ${body.summary || 'การปรึกษาเสร็จสิ้น'}\n`;
    const updatedNotes = (appointment.notes || '') + completionNote;

    await supabase
      .from('appointments')
      .update({ notes: updatedNotes })
      .eq('id', params.id);

    // Send completion email to customer
    if (appointment.customer_email) {
      void sendAppointmentCompletionEmail({
        to: appointment.customer_email,
        customerName: appointment.customer_name,
        appointmentId: params.id,
        salesName: salesUser.name,
        summary: body.summary || 'ปรึกษาแล้ว',
        nextSteps: body.nextSteps,
        trackingUrl: `${config.frontendUrl}/appointment/${params.id}`,
      });
    }

    // Add completion message to chat
    await supabase.from('chat_messages').insert({
      session_id: appointment.id,
      sender: 'sales',
      author_name: salesUser.name,
      message: `✅ การนัดหมายเสร็จสิ้น\n\n📝 สรุป: ${body.summary || 'การปรึกษาเสร็จสิ้น'}\n\n${body.nextSteps ? `📋 ผลการปรึกษา:\n${body.nextSteps}` : ''}`,
      is_important: false,
    });

    return { ok: true };
  }, {
    body: t.Object({ 
      summary: t.Optional(t.String()),
      nextSteps: t.Optional(t.String()),
    }),
  })
  // ===== SALES TRANSACTIONS & REVIEWS =====
  .post('/api/sales/transactions', async ({ body, headers, set }) => {
    // Record a sales transaction (purchase)
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    const { data: transaction, error } = await supabase
      .from('sales_transactions')
      .insert({
        sales_id: salesUser.id,
        session_id: body.sessionId || null,
        customer_name: body.customerName,
        customer_email: body.customerEmail || null,
        amount: body.amount,
        product_name: body.productName || null,
        description: body.description || null,
        status: body.status || 'completed',
      })
      .select('*')
      .single();

    if (error) {
      set.status = 500;
      return { error: 'Failed to record transaction' };
    }

    return { ok: true, transaction };
  }, {
    body: t.Object({
      sessionId: t.Optional(t.String()),
      customerName: t.String(),
      customerEmail: t.Optional(t.String()),
      amount: t.Number(),
      productName: t.Optional(t.String()),
      description: t.Optional(t.String()),
      status: t.Optional(t.String()),
    }),
  })
  .get('/api/sales/transactions', async ({ headers, set }) => {
    // Get transactions for the logged-in sales person
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    const { data: transactions, error } = await supabase
      .from('sales_transactions')
      .select('*, sales_reviews(*)')
      .eq('sales_id', salesUser.id)
      .order('created_at', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch transactions' };
    }

    return transactions || [];
  })
  .post('/api/sales/transactions/:id/review', async ({ params, body, set }) => {
    // Record a review for a sales transaction
    const { data: transaction } = await supabase
      .from('sales_transactions')
      .select('sales_id, customer_name, customer_email')
      .eq('id', params.id)
      .maybeSingle();

    if (!transaction) {
      set.status = 404;
      return { error: 'Transaction not found' };
    }

    // Check if review already exists
    const { data: existingReview } = await supabase
      .from('sales_reviews')
      .select('id')
      .eq('transaction_id', params.id)
      .maybeSingle();

    if (existingReview) {
      set.status = 400;
      return { error: 'Review already exists for this transaction' };
    }

    const { data: review, error } = await supabase
      .from('sales_reviews')
      .insert({
        transaction_id: params.id,
        sales_id: transaction.sales_id,
        customer_name: body.customerName || transaction.customer_name,
        customer_email: body.customerEmail || transaction.customer_email,
        rating: body.rating,
        review_text: body.reviewText || null,
      })
      .select('*')
      .single();

    if (error) {
      set.status = 500;
      return { error: 'Failed to record review' };
    }

    return { ok: true, review };
  }, {
    body: t.Object({
      rating: t.Number(),
      reviewText: t.Optional(t.String()),
      customerName: t.Optional(t.String()),
      customerEmail: t.Optional(t.String()),
    }),
  })
  .get('/api/sales/reviews/:salesId', async ({ params, set }) => {
    // Get reviews for a specific sales person
    const { data: reviews, error } = await supabase
      .from('sales_reviews')
      .select('*, sales_transactions(*)')
      .eq('sales_id', params.salesId)
      .order('created_at', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch reviews' };
    }

    return reviews || [];
  })
  .get('/api/manager/dashboard', async ({ headers, set }) => {
    // Manager dashboard - view all sales performance
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let decoded: any;
    try {
      decoded = jwt.verify(token, config.jwtSecret);
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    // Check if user is manager
    const { data: user, error: userError } = await supabase
      .from('sales_users')
      .select('is_manager')
      .eq('id', decoded.id)
      .single();

    if (userError || !user || !user.is_manager) {
      set.status = 403;
      return { error: 'Forbidden: Not a manager' };
    }

    // Get sales performance stats from the view
    const { data: stats, error } = await supabase
      .from('sales_performance_stats')
      .select('*')
      .order('total_sales_amount', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch sales stats' };
    }

    // Get recent transactions
    const { data: recentTransactions } = await supabase
      .from('sales_transactions')
      .select('*, sales_users(name, email)')
      .order('created_at', { ascending: false })
      .limit(50);

    return {
      sales_stats: stats || [],
      recent_transactions: recentTransactions || [],
      summary: {
        total_sales: stats?.reduce((sum, s) => sum + parseFloat(s.total_sales_amount || 0), 0) || 0,
        total_reviews: stats?.reduce((sum, s) => sum + (s.total_reviews || 0), 0) || 0,
        avg_rating: stats && stats.length > 0 
          ? (stats.reduce((sum, s) => sum + (s.avg_rating || 0), 0) / stats.length).toFixed(2)
          : '0.00',
        active_sales_people: stats?.length || 0,
      },
    };
  })
  .get('/api/sales/dashboard', async ({ headers, set }) => {
    // Sales dashboard with key metrics
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let salesUser;
    try {
      salesUser = jwt.verify(token, config.jwtSecret) as { id: string; email: string; name: string };
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    // Get appointments for this sales person
    const { data: appointments } = await supabase
      .from('appointments')
      .select('id, status, created_at, booking_slots(starts_at)')
      .eq('session_id', salesUser.id)
      .order('created_at', { ascending: false });

    // Get chat sessions
    const { data: sessions } = await supabase
      .from('chat_sessions')
      .select('*')
      .eq('assigned_sales_id', salesUser.id);

    // Count statistics
    const stats = {
      total_appointments: appointments?.length || 0,
      completed: appointments?.filter(a => a.status === 'completed').length || 0,
      pending: appointments?.filter(a => a.status === 'pending').length || 0,
      cancelled: appointments?.filter(a => a.status === 'cancelled').length || 0,
      total_chats: sessions?.length || 0,
      active_chats: sessions?.filter(s => s.status === 'assigned').length || 0,
      closed_chats: sessions?.filter(s => s.status === 'closed').length || 0,
      completed_today: appointments?.filter(a => 
        a.status === 'completed' && 
        new Date(a.created_at).toDateString() === new Date().toDateString()
      ).length || 0,
    };

    return stats;
  })
  .get('/api/manager/sales/:salesId/chats', async ({ headers, params, set }) => {
    // Get all chats for a specific sales person (manager view)
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let decoded: any;
    try {
      decoded = jwt.verify(token, config.jwtSecret);
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    // Check if user is manager
    const { data: user, error: userError } = await supabase
      .from('sales_users')
      .select('is_manager')
      .eq('id', decoded.id)
      .single();

    if (userError || !user || !user.is_manager) {
      set.status = 403;
      return { error: 'Forbidden: Not a manager' };
    }

    const { data: chats, error } = await supabase
      .from('chat_sessions')
      .select('*, messages: chat_messages(*)')
      .eq('assigned_sales_id', params.salesId)
      .order('created_at', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch chats' };
    }

    return chats || [];
  })
  .get('/api/manager/sales/:salesId/reviews', async ({ headers, params, set }) => {
    // Get all reviews for a specific sales person (manager view)
    const authHeader = headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      set.status = 401;
      return { error: 'Unauthorized' };
    }

    const token = authHeader.substring(7);
    let decoded: any;
    try {
      decoded = jwt.verify(token, config.jwtSecret);
    } catch {
      set.status = 401;
      return { error: 'Invalid token' };
    }

    // Check if user is manager
    const { data: user, error: userError } = await supabase
      .from('sales_users')
      .select('is_manager')
      .eq('id', decoded.id)
      .single();

    if (userError || !user || !user.is_manager) {
      set.status = 403;
      return { error: 'Forbidden: Not a manager' };
    }

    const { data: reviews, error } = await supabase
      .from('sales_reviews')
      .select('*')
      .eq('sales_id', params.salesId)
      .order('created_at', { ascending: false });

    if (error) {
      set.status = 500;
      return { error: 'Failed to fetch reviews' };
    }

    return reviews || [];
  })
  .post('/api/sales/appointments/:appointmentId/reviews', async ({ params, body, set }) => {
    // Record a direct review without a transaction (customer review of sales person)
    try {
      const { sales_id, rating, review_text, customer_name, customer_email } = body as {
        sales_id: string;
        rating: number;
        review_text?: string;
        customer_name: string;
        customer_email?: string;
      };

      if (!rating || rating < 1 || rating > 5) {
        set.status = 400;
        return { error: 'Invalid rating' };
      }

      // Create a review record
      const { data: review, error } = await supabase
        .from('sales_reviews')
        .insert({
          sales_id,
          customer_name,
          customer_email: customer_email || null,
          rating,
          review_text: review_text || null,
        })
        .select()
        .single();

      if (error) {
        set.status = 500;
        return { error: 'Failed to record review' };
      }

      return { ok: true, review };
    } catch (err) {
      set.status = 500;
      return { error: 'Internal server error' };
    }
  })
  .listen(config.port);

console.log(`Elysia server running at http://localhost:${config.port}`);
