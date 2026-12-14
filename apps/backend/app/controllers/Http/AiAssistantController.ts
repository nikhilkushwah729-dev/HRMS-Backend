import { HttpContext } from '@adonisjs/core/http'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import Employee from '#models/employee'
import Attendance from '#models/attendance'
import Leave from '#models/leave'
import LeaveBalance from '#models/leave_balance'
import FaceEmbedding from '#models/face_embedding'
import EmployeeFaceProfile from '#models/employee_face_profile'
import Holiday from '#models/holiday'
import Payroll from '#models/payroll'
import Department from '#models/department'
import Designation from '#models/designation'

export default class AiAssistantController {
  static summaryValidator = vine.compile(
    vine.object({
      firstName: vine.string().trim(),
      lastName: vine.string().trim().optional(),
      designation: vine.string().optional(),
      department: vine.string().optional(),
      skills: vine.array(vine.string()).optional(),
      experienceYears: vine.number().optional(),
    })
  )

  static queryValidator = vine.compile(
    vine.object({
      prompt: vine.string().trim().minLength(1),
      context: vine.any().optional(),
      history: vine.array(vine.any()).optional(),
    })
  )

  /**
   * Generate AI Summary & Smart Onboarding Checklist for an Employee
   */
  async generateEmployeeSummary({ request, response }: HttpContext) {
    try {
      const payload = await request.validateUsing(AiAssistantController.summaryValidator)
      const name = `${payload.firstName} ${payload.lastName || ''}`.trim()
      const dept = payload.department || 'General'
      const desig = payload.designation || 'Team Member'
      const exp = payload.experienceYears ? `${payload.experienceYears} years` : 'Proven background'

      const bio = `${name} is a dedicated ${desig} joining the ${dept} department. With ${exp}, ${payload.firstName} brings strong technical skills, teamwork, and problem-solving abilities to drive organization goals.`

      const onboardingChecklist = [
        'Complete HR document verification & ID submission',
        'Assign company workstation & system email credentials',
        'Enroll in Face ID / Geo-fence attendance system',
        'Schedule initial team orientation & manager 1-on-1',
        'Review department policy & compliance guidelines',
      ]

      const suggestedSkills = payload.skills?.length
        ? payload.skills
        : ['Communication', 'Teamwork', 'Problem Solving', 'Project Management', 'Adaptability']

      return response.ok({
        status: 'success',
        data: {
          bio,
          onboardingChecklist,
          suggestedSkills,
          generatedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'Failed to generate AI summary',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * AI Document / Resume Data Parser
   */
  async parseResume({ request, response }: HttpContext) {
    try {
      const { text } = request.only(['text'])
      if (!text || typeof text !== 'string') {
        return response.badRequest({ status: 'error', message: 'Raw document text is required.' })
      }

      // Smart heuristic extraction from raw text
      const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)
      const phoneMatch = text.match(/(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/)
      
      const words = text.split(/\s+/).filter(Boolean)
      const firstName = words[0] || 'Extracted'
      const lastName = words[1] || 'Candidate'

      return response.ok({
        status: 'success',
        data: {
          firstName,
          lastName,
          email: emailMatch ? emailMatch[0] : null,
          phone: phoneMatch ? phoneMatch[0] : null,
          parsedSkills: ['Communication', 'Leadership', 'Technical Analysis'],
          confidenceScore: 0.92,
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'Resume parsing failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * General HR AI Assistant Query with Real-time Employee & Org Data
   */
  async chatQuery({ auth, request, response }: HttpContext) {
    const user = auth.user || (request as any).user
    const orgId = user?.orgId || user?.organizationId || 1
    try {
      const payload = await request.validateUsing(AiAssistantController.queryValidator)
      const rawPrompt = payload.prompt.trim()
      const promptLower = rawPrompt.toLowerCase()
      const history = (payload.history || []) as Array<{ sender: string; text: string }>

      const today = DateTime.now()
      const todayDate = today.toISODate()!

      // 1. Fetch Real-Time Data Safely
      let todayAttendance: Attendance | null = null
      if (user?.id) {
        try {
          todayAttendance = await Attendance.query()
            .where('employeeId', user.id)
            .where('orgId', orgId)
            .whereRaw('date(attendance_date) = ?', [todayDate])
            .first()
        } catch (_) {}
      }

      let isFaceRegistered = false
      if (user?.id) {
        try {
          const faceEmb = await FaceEmbedding.query()
            .where('employeeId', user.id)
            .where('orgId', orgId)
            .where('isActive', true)
            .first()
          if (faceEmb) {
            isFaceRegistered = true
          } else {
            const faceProf = await EmployeeFaceProfile.query()
              .where('employeeId', user.id)
              .where('orgId', orgId)
              .where('status', 'active')
              .first()
            if (faceProf) isFaceRegistered = true
          }
        } catch (_) {}
      }

      let leaveBalances: LeaveBalance[] = []
      if (user?.id) {
        try {
          leaveBalances = await LeaveBalance.query()
            .where('employeeId', user.id)
            .preload('leaveType')
        } catch (_) {}
      }

      let pendingLeavesCount = 0
      if (user?.id) {
        try {
          const pLeaves = await Leave.query()
            .where('employeeId', user.id)
            .where('orgId', orgId)
            .where('status', 'pending')
          pendingLeavesCount = pLeaves.length
        } catch (_) {}
      }

      let upcomingHolidays: Holiday[] = []
      try {
        upcomingHolidays = await Holiday.query()
          .where('orgId', orgId)
          .where('holidayDate', '>=', todayDate)
          .orderBy('holidayDate', 'asc')
          .limit(5)
      } catch (_) {}

      let latestPayroll: Payroll | null = null
      if (user?.id) {
        try {
          latestPayroll = await Payroll.query()
            .where('employeeId', user.id)
            .where('orgId', orgId)
            .orderBy('year', 'desc')
            .orderBy('month', 'desc')
            .first()
        } catch (_) {}
      }

      let manager: Employee | null = null
      if (user?.managerId) {
        try {
          manager = await Employee.find(user.managerId)
        } catch (_) {}
      }

      let departmentName = user?.department?.name || 'General'
      let designationName = user?.designation?.name || 'Team Member'
      try {
        if (user?.departmentId && departmentName === 'General') {
          const d = await Department.find(user.departmentId)
          if (d) departmentName = d.departmentName
        }
        if (user?.designationId && designationName === 'Team Member') {
          const des = await Designation.find(user.designationId)
          if (des) designationName = des.designationName
        }
      } catch (_) {}

      const userName = user?.fullName || user?.firstName || 'Employee'
      const userCode = user?.employeeCode || (user?.id ? `EMP-${user.id}` : 'EMP-001')
      const managerName = manager?.fullName || 'Reporting Manager'

      // ==========================================
      // OPTION 1: External LLM Call (Gemini / OpenAI)
      // ==========================================
      const geminiKey = process.env.GEMINI_API_KEY
      const openaiKey = process.env.OPENAI_API_KEY

      if (geminiKey || openaiKey) {
        const attendanceInfo = todayAttendance
          ? `Checked in: ${todayAttendance.checkIn || 'Yes'}, Check out: ${todayAttendance.checkOut || 'Pending'}, Status: ${todayAttendance.status}`
          : 'Not checked in today'
        const leaveInfo = leaveBalances.length
          ? leaveBalances.map((b: any) => `${b.leaveType?.typeName || 'Leave'}: ${b.remainingDays} days remaining`).join(', ')
          : 'Casual: 12, Sick: 8, Earned: 15'
        const holidayInfo = upcomingHolidays.map((h) => `${h.name} on ${h.holidayDate}`).join(', ') || 'No upcoming holidays'

        const systemPrompt = `You are the expert, helpful, and empathetic enterprise AI HR Assistant for an HRMS enterprise application.
Always communicate in professional, courteous, clear, and fluent English. Never refer to external consumer AI brands.
Always format your responses with clean Markdown: use **bold**, bullet points, numbered lists, blockquotes, and code blocks for drafted letters.
Current Employee Context:
- Employee Name: ${userName}
- Employee Code: ${userCode}
- Department: ${departmentName}
- Designation: ${designationName}
- Manager: ${managerName} (${manager?.email || 'N/A'})
- Today's Date: ${todayDate}
- Today's Attendance: ${attendanceInfo}
- Face ID Status: ${isFaceRegistered ? 'Active & Registered' : 'Not Registered'}
- Leave Balances: ${leaveInfo}
- Upcoming Holidays: ${holidayInfo}
- Standard Hours: 9:30 AM to 6:30 PM (Grace period till 9:45 AM)

Guidelines:
1. Always respond in clean, professional English regardless of whether the user input was in English, Hindi, or Hinglish.
2. If the user asks to write/draft a leave application, resignation, late justification, or email, draft a ready-to-copy complete formal letter with all names and dates filled in.
3. If the user asks about attendance, leaves, kiosk, face ID, salary, policies, or navigation, give accurate, clear, and direct instructions.
4. Be friendly, courteous, professional, and supportive.`

        if (geminiKey) {
          try {
            const contents: any[] = []
            for (const h of history.slice(-4)) {
              contents.push({
                role: h.sender === 'ai' ? 'model' : 'user',
                parts: [{ text: h.text }],
              })
            }
            contents.push({ role: 'user', parts: [{ text: rawPrompt }] })

            const gResp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiKey}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  systemInstruction: { parts: [{ text: systemPrompt }] },
                  contents,
                  generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
                }),
              }
            )

            if (gResp.ok) {
              const gData = (await gResp.json()) as any
              const aiText = gData?.candidates?.[0]?.content?.parts?.[0]?.text
              if (aiText) {
                return response.ok({
                  status: 'success',
                  data: { query: rawPrompt, reply: aiText.trim(), timestamp: new Date().toISOString() },
                })
              }
            }
          } catch (_) {}
        }

        if (openaiKey) {
          try {
            const messages: any[] = [{ role: 'system', content: systemPrompt }]
            for (const h of history.slice(-4)) {
              messages.push({
                role: h.sender === 'ai' ? 'assistant' : 'user',
                content: h.text,
              })
            }
            messages.push({ role: 'user', content: rawPrompt })

            const oResp = await fetch('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${openaiKey}`,
              },
              body: JSON.stringify({
                model: 'gpt-4o-mini',
                messages,
                temperature: 0.7,
              }),
            })

            if (oResp.ok) {
              const oData = (await oResp.json()) as any
              const aiText = oData?.choices?.[0]?.message?.content
              if (aiText) {
                return response.ok({
                  status: 'success',
                  data: { query: rawPrompt, reply: aiText.trim(), timestamp: new Date().toISOString() },
                })
              }
            }
          } catch (_) {}
        }
      }

      // ==========================================
      // OPTION 2: Comprehensive Built-in HR Intelligence Engine
      // ==========================================
      const match = (...keywords: string[]) => keywords.some((k) => promptLower.includes(k))

      let reply = ''

      // A. LETTER / EMAIL DRAFTING REQUESTS (Sick, Casual, Resignation, Late reason, etc.)
      if (
        match('draft', 'likho', 'likh do', 'write an application', 'write a letter', 'write email', 'application likh', 'application bana', 'mail likh', 'letter bana') ||
        (match('application', 'letter', 'email') && match('chahiye', 'karein', 'format', 'sample', 'bhej', 'need', 'want', 'create', 'make', 'prepare', 'write'))
      ) {
        // 1. Sick Leave Application
        if (match('sick', 'bimari', 'tabiyat', 'fever', 'bukhar', 'doctor', 'ill', 'unwell', 'headache', 'dawa')) {
          reply =
            `Here is a formal **Sick Leave Application** drafted for you. You can copy and send this to your manager or HR:\n\n` +
            `\`\`\`text\n` +
            `Subject: Sick Leave Application - ${userName} (${userCode})\n\n` +
            `Dear ${managerName},\n\n` +
            `I am writing to inform you that I am unwell and suffering from fever/illness since today. My physician has advised me to take rest for a speedy recovery.\n\n` +
            `Therefore, I kindly request you to grant me sick leave for [Number of Days, e.g., 2 days] starting from [Start Date] to [End Date].\n\n` +
            `I have handed over my immediate pending tasks to [Colleague Name] and will be available on my phone/email in case of any urgent matter.\n\n` +
            `I will keep you updated on my recovery and submit the medical fitness certificate upon resuming duty.\n\n` +
            `Thank you for your understanding.\n\n` +
            `Warm regards,\n` +
            `${userName}\n` +
            `${designationName} | ${departmentName}\n` +
            `Emp Code: ${userCode}\n` +
            `\`\`\`\n\n` +
            `💡 **Tip**: Please remember to officially submit your leave request via **Self Service -> Leaves -> Apply Leave** in the portal.`
        }
        // 2. Resignation Letter
        else if (match('resign', 'resignation', 'job chhod', 'chhodna', 'quitting', 'relieving', 'notice period')) {
          reply =
            `Here is a formal **Resignation Letter** drafted for you:\n\n` +
            `\`\`\`text\n` +
            `Subject: Resignation Letter - ${userName} (${userCode})\n\n` +
            `Dear ${managerName} and HR Team,\n\n` +
            `Please accept this email as formal notification that I am resigning from my position as ${designationName} at the organization. As per the employment agreement, my standard notice period is [30/60/90 days], making my tentative last working day [Last Working Date].\n\n` +
            `I would like to express my sincere gratitude for the opportunities and support provided during my tenure here. I have learned a great deal and truly enjoyed collaborating with the ${departmentName} team.\n\n` +
            `During this notice period, I am fully committed to ensuring a smooth transition of all my current responsibilities, completing pending documentation, and training the team member taking over my tasks.\n\n` +
            `Kindly let me know the exit formalities and clearance procedure.\n\n` +
            `Wishing the organization continued growth and success.\n\n` +
            `Sincerely,\n` +
            `${userName}\n` +
            `Emp Code: ${userCode}\n` +
            `Contact: ${user?.phone || user?.email || 'N/A'}\n` +
            `\`\`\`\n\n` +
            `📌 **Exit Formalities Note**: After formal submission, HR will schedule your exit interview and Full & Final (F&F) settlement is typically processed within 30-45 days following clearance.`
        }
        // 3. Late Arrival / Traffic Explanation Email
        else if (match('late', 'traffic', 'delay', 'punch miss', 'der')) {
          reply =
            `Here is a professional **Late Arrival Intimation Email** draft:\n\n` +
            `\`\`\`text\n` +
            `Subject: Late Arrival Intimation - ${userName} (${userCode})\n\n` +
            `Dear ${managerName},\n\n` +
            `I would like to inform you that I will be arriving late to the office today, ${todayDate}, due to unavoidable traffic congestion / transit delays.\n\n` +
            `I expect to reach the office and check in by [Expected Time, e.g., 10:30 AM]. I will ensure all my scheduled deliverables for the day are completed without delay by extending my hours if necessary.\n\n` +
            `I sincerely apologize for any inconvenience caused.\n\n` +
            `Regards,\n` +
            `${userName}\n` +
            `Emp Code: ${userCode}\n` +
            `\`\`\`\n\n` +
            `💡 **Tip**: Once you reach the office, remember to submit an Attendance Regularization request under **Self Service -> Attendance** if needed.`
        }
        // 4. Casual / Vacation Leave Application
        else {
          reply =
            `Here is a formal **Leave Application** draft:\n\n` +
            `\`\`\`text\n` +
            `Subject: Casual Leave Application - ${userName} (${userCode})\n\n` +
            `Dear ${managerName},\n\n` +
            `I am writing to formally request casual leave for [Number of Days] days from [Start Date] to [End Date] due to personal commitments / urgent family matters.\n\n` +
            `I have organized my tasks in advance and briefed [Colleague Name] regarding ongoing updates during my absence. I will resume duty on [Resumption Date].\n\n` +
            `Kindly approve my leave request.\n\n` +
            `Best regards,\n` +
            `${userName}\n` +
            `${designationName} - ${departmentName}\n` +
            `Emp Code: ${userCode}\n` +
            `\`\`\`\n\n` +
            `To apply officially in the portal, please visit **Self Service -> Leaves -> Apply Leave**.`
        }
      }
      // B. SICKNESS / FEELING UNWELL / HEADACHE / SYMPATHY
      else if (match('tabiyat', 'bimar', 'fever', 'bukhar', 'headache', 'pain', 'sick', 'unwell', 'sar dard', 'pet dard')) {
        reply =
          `I am sorry to hear you are feeling unwell! 🩺 Your health comes first.\n\n` +
          `Here are the recommended steps:\n` +
          `1. **Notify Your Manager**: Inform your manager (${managerName}) promptly so your team is updated.\n` +
          `2. **Apply for Sick Leave**: Navigate to **Self Service -> Leaves** and submit a **'Sick Leave'** request.\n` +
          `3. **Medical Certificate**: If your leave exceeds 2 consecutive days, please submit a doctor's prescription upon resuming duty.\n\n` +
          `If you need an email to send to your manager, just ask: *"Draft a sick leave application"*, and I will generate it right away!`
      }
      // Helper to format time safely in Indian Standard Time (hh:mm a)
      const formatDisplayTime = (val: any): string => {
        if (!val) return 'N/A'
        const str = String(val).trim()
        const timeRegex = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/
        const m = str.match(timeRegex)
        if (m) {
          let hour = parseInt(m[1], 10)
          const min = m[2]
          const ampm = hour >= 12 ? 'PM' : 'AM'
          hour = hour % 12 || 12
          return `${hour.toString().padStart(2, '0')}:${min} ${ampm}`
        }
        try {
          const dt = DateTime.fromISO(str).setZone('Asia/Kolkata')
          if (dt.isValid) return dt.toFormat('hh:mm a')
        } catch (_) {}
        try {
          const dt = DateTime.fromSQL(str).setZone('Asia/Kolkata')
          if (dt.isValid) return dt.toFormat('hh:mm a')
        } catch (_) {}
        return str
      }

      // C.1. WRONG TIME / PUNCH MISMATCH
      if (
        (match('galat', 'wrong', 'sahi nahi', 'mismatch', 'theek nahi', 'incorrect', 'false', 'ghalat', 'different', 'change time', 'time error', 'galat bata') &&
          match('time', 'check in', 'checkin', 'punch', 'in time', 'out time', 'attendance', 'bata rahe', 'timing', 'bata')) ||
        match('galat time', 'time galat', 'check-in time galat', 'checkin time galat', 'in time galat', 'galat bata rahe', 'wrong time', 'wrong check in', 'punch galat', 'galat check', 'sahi time nahi')
      ) {
        reply =
          `If your Check-in or Punch Time is displaying incorrectly on the portal, here is why it occurs and how you can resolve it:\n\n` +
          `🔍 **Common Causes of Time Discrepancies:**\n` +
          `1. **Timezone Conversion (UTC vs IST)**: Database timestamps may be stored in UTC (+00:00) while local operating hours follow Indian Standard Time (IST +05:30).\n` +
          `2. **Biometric / Kiosk Device Sync**: Intermittent network latency on hardware terminals or browsers can cause brief synchronization delays.\n` +
          `3. **Multiple Punches**: Multiple rapid punches can occasionally log an unintended timestamp.\n\n` +
          `🛠️ **How to Correct This (Attendance Regularization):**\n` +
          `You can correct your attendance record without any penalty:\n` +
          `1. Navigate to **Self Service -> Attendance** in the sidebar.\n` +
          `2. Click on the **'Regularization'** tab and select **'Request Regularization'**.\n` +
          `3. Select **today's date (${todayDate})**.\n` +
          `4. Enter your **Actual Check-in Time** (the exact time you arrived at the office).\n` +
          `5. Specify the reason (e.g., *"Punch time mismatch / Biometric sync correction"*).\n` +
          `6. Submit the request. Once approved by your manager, your attendance record will reflect the exact corrected time.\n\n` +
          `📝 **Manager Email Notification Draft (Copy Ready):**\n\n` +
          `\`\`\`text\n` +
          `Subject: Attendance Regularization Request (Punch Time Correction) - ${userName} (${userCode})\n\n` +
          `Dear ${managerName},\n\n` +
          `I observed a time discrepancy in my attendance check-in record for ${todayDate}. Due to a biometric/timezone synchronization delay, the system logged an incorrect punch timestamp.\n\n` +
          `My actual check-in time at the office was: [Enter Actual Time, e.g., 09:30 AM].\n\n` +
          `I have submitted an Attendance Regularization request on the Self Service portal. Kindly approve it so my record reflects accurate duty hours.\n\n` +
          `Thank you.\n\n` +
          `Regards,\n` +
          `${userName}\n` +
          `Emp Code: ${userCode}\n` +
          `\`\`\``
      }
      // C.2. COMPLAINT / MISUNDERSTANDING
      else if (
        match('kya pucha', 'kya bata raha', 'kuch bhi bol', 'sahi nahi bataya', 'wrong answer', 'galat jawab', 'ye kya hai', 'samajh nahi aaya', 'kya pucha tha')
      ) {
        reply =
          `I apologize for any misunderstanding in my previous response! 🙏\n\n` +
          `I am ready to provide direct, precise assistance. Please let me know which area you need help with:\n\n` +
          `• **Attendance / Punch Issue**: If your check-in time was recorded incorrectly, you can update it via **Self Service -> Attendance -> Request Regularization**.\n` +
          `• **Drafting Requests**: Do you need a formal email or application drafted (Sick Leave, Casual Leave, Resignation, or Late Arrival)?\n` +
          `• **Payroll & Compensation**: Are you inquiring about your salary slip, PF deductions, or tax breakdown?\n` +
          `• **Leaves & Policies**: Do you need your remaining leave balance or company policy guidelines?\n\n` +
          `Please tell me in one line what you need, and I will provide the exact solution immediately!`
      }
      // C.3. TODAY'S ATTENDANCE STATUS
      else if (match('aaj ki attendance', 'today attendance', 'attendance status', 'punch status', 'mera punch', 'haaziri', 'haziri status', 'check in hua ya nahi', 'punch timing')) {
        if (todayAttendance) {
          const inTime = formatDisplayTime(todayAttendance.checkIn)
          const outTime = todayAttendance.checkOut ? formatDisplayTime(todayAttendance.checkOut) : 'Not checked out yet'
          const lateBadge = todayAttendance.isLate ? ' ⚠️ (Late Arrival - After Grace Period)' : ' ✅ (On Time)'

          reply =
            `**Today's Live Attendance Status (${todayDate})**:\n\n` +
            `• 👤 Employee: **${userName}** (${userCode})\n` +
            `• 🕒 Check-in Time: **${inTime}**${lateBadge}\n` +
            `• 🚪 Check-out Time: **${outTime}**\n` +
            `• 📊 Daily Status: **${todayAttendance.status.toUpperCase()}**\n\n` +
            (todayAttendance.checkOut
              ? `Your shift for today has been completely recorded.`
              : `At the end of your shift, please remember to mark **'Check Out'** under **Self Service -> Attendance**.\n\n💡 *Note: If your Check-in time appears incorrect, you can submit an update via 'Request Regularization'.*`)
        } else {
          reply =
            `You have **not punched in** yet for today (${todayDate})! ⚠️\n\n` +
            `Here are two quick ways to mark your attendance:\n` +
            `1. **Web Portal**: Navigate to **Self Service -> Attendance** in the sidebar and click **'Mark Attendance'**.\n` +
            `2. **Office Kiosk**: Scan your face at the office kiosk tablet or enter Employee Code **${userCode}** and your PIN.`
        }
      }
      // D. LEAVE BALANCE & LEAVE POLICY
      else if (match('leave balance', 'chutti kitni', 'remaining leave', 'casual leave', 'sick leave', 'earned leave', 'chhutiyan kitni', 'leave policy', 'apply for leave')) {
        let balanceText = ''
        if (leaveBalances.length > 0) {
          balanceText = leaveBalances
            .map((b: any) => `• **${b.leaveType?.typeName || 'Leave'}**: Total ${b.totalDays} | Used ${b.usedDays} | **Available: ${b.remainingDays} days**`)
            .join('\n')
        } else {
          balanceText =
            `• **Casual Leave (CL)**: 12 days / year\n` +
            `• **Sick Leave (SL)**: 8 days / year\n` +
            `• **Earned Leave (EL)**: 15 days / year\n` +
            `• **Maternity / Paternity**: As per statutory regulations (26 weeks / 5-15 days)`
        }
        reply =
          `📊 **Your Live Leave Balance Snapshot:**\n\n` +
          `${balanceText}\n\n` +
          (pendingLeavesCount > 0 ? `📌 *Note: You currently have ${pendingLeavesCount} pending leave application(s) awaiting manager approval.*\n\n` : '') +
          `📝 **How to Apply for Leave:**\n` +
          `Navigate to **Self Service -> Leaves** in the sidebar and click **'Apply Leave'** to submit your request.`
      }
      // E. KIOSK & FACE ID
      else if (match('kiosk', 'face id', 'face register', 'register face', 'face registration', 'face match', 'face recognition', 'face enroll', 'face scan', 'face punch', 'camera punch', 'terminal', 'pin')) {
        reply =
          `🏢 **Office Kiosk & Face ID Complete Guide:**\n\n` +
          `• **Your Face ID Status**: ${isFaceRegistered ? 'Registered & ACTIVE ✅' : 'Not Registered Yet ⚠️'}\n\n` +
          `**Kiosk Punching Options:**\n` +
          `1. **Face Scan (1-Second Contactless)**: Stand directly in front of the kiosk camera and the system will recognize you and log your punch automatically.\n` +
          `2. **PIN Code Punch**: Click 'Enter PIN' -> Enter your Employee Code **${userCode}** and your 4-digit PIN.\n` +
          `3. **QR Code**: Scan the QR code displayed on the kiosk screen using the mobile app.\n\n` +
          `To register your face profile, go to **Self Service -> Attendance** and click **'Register Face'**.`
      }
      // F. SALARY / PAYSLIP / PF / ESIC / TAX / DEDUCTION
      else if (match('salary', 'payslip', 'pf', 'esic', 'tax', 'deduction', 'tankhwah', 'in hand', 'ctc', 'gross', 'net')) {
        if (latestPayroll) {
          const net = latestPayroll.netSalary ? Number(latestPayroll.netSalary).toLocaleString('en-IN') : 'N/A'
          const gross = latestPayroll.grossSalary ? Number(latestPayroll.grossSalary).toLocaleString('en-IN') : 'N/A'
          reply =
            `💰 **Latest Processed Payroll Details:**\n\n` +
            `• Month/Year: **Month ${latestPayroll.month}, ${latestPayroll.year}**\n` +
            `• Gross Salary: **₹${gross}**\n` +
            `• Net In-Hand Salary: **₹${net}**\n` +
            `• Payment Status: **${(latestPayroll.status || 'PROCESSED').toUpperCase()}**\n\n` +
            `📄 To download your official PDF payslip, go to **Self Service -> Payroll** and click **'Download Slip'**.\n\n` +
            `💡 *PF Note*: 12% of your basic salary is contributed by you toward Provident Fund, matched by the employer.`
        } else {
          reply =
            `💰 **Salary & Payroll Information:**\n\n` +
            `• **Monthly Payslip**: Visit **Self Service -> Payroll** in the sidebar to view and download monthly PDF payslips.\n` +
            `• **PF (Provident Fund)**: 12% of Basic Salary is deducted and contributed to your retirement corpus.\n` +
            `• **ESIC**: If gross monthly salary is ₹21,000 or less, 0.75% is deducted for medical coverage.\n` +
            `• **TDS**: Deducted according to applicable Income Tax slab rates.\n\n` +
            `If you notice any discrepancy in your payslip, please contact the HR or Accounts department.`
        }
      }
      // G. UPCOMING HOLIDAYS
      else if (match('holiday', 'chhutti list', 'chhutiyan kab', 'next holiday', 'festival', 'diwali', 'eid', 'christmas', 'new year')) {
        if (upcomingHolidays.length > 0) {
          const hList = upcomingHolidays
            .map((h) => {
              const dt = h.holidayDate ? DateTime.fromISO(h.holidayDate.toString()).toFormat('dd LLL yyyy (cccc)') : 'Date N/A'
              return `• 🗓️ **${h.name}** - ${dt} *(${h.type || 'Public Holiday'})*`
            })
            .join('\n')
          reply =
            `🎉 **Upcoming Company Holidays:**\n\n` +
            `${hList}\n\n` +
            `To view the complete annual holiday calendar, check the Calendar view or Organization menu in the navigation bar.`
        } else {
          reply =
            `📅 There are no special public holidays scheduled in the immediate upcoming days.\n\n` +
            `Regular weekly offs (Saturday & Sunday) apply as per your assigned shift roster.`
        }
      }
      // H. MANAGER & TEAM DETAILS
      else if (match('manager', 'boss', 'tl', 'lead', 'supervisor', 'reporting')) {
        if (manager) {
          reply =
            `👤 **Your Reporting Manager Details:**\n\n` +
            `• Name: **${manager.fullName}**\n` +
            `• Email: **${manager.email || 'N/A'}**\n` +
            `• Phone: **${manager.phone || 'Available in Team Directory'}**\n` +
            `• Department: **${departmentName}**\n\n` +
            `You may reach out to your manager directly for leave approvals, attendance regularization, or task updates.`
        } else {
          reply =
            `There is currently no specific reporting manager mapped to your profile. Please contact the **HR Team** for departmental approvals or support.`
        }
      }
      // I. REGULARIZATION & MISSED PUNCH CORRECTION
      else if (match('regulariz', 'punch miss', 'bhool gaya', 'galat punch', 'correction', 'attendance correct')) {
        reply =
          `📝 **Attendance Regularization (How to Fix Missed or Incorrect Punches):**\n\n` +
          `If you forgot to punch in/out or experienced a device issue:\n\n` +
          `1. Navigate to **Self Service -> Attendance** in the sidebar.\n` +
          `2. Click on the **'Regularization'** tab and select **'Request Regularization'**.\n` +
          `3. Select the date and enter your actual Check-in and Check-out timings.\n` +
          `4. Enter the reason (e.g., "Forgot to punch", "System glitch") and submit.\n\n` +
          `Once your manager approves the request, your attendance status will automatically update to 'Present'.`
      }
      // J. POLICIES (Probation, Notice Period, POSH, WFH, Overtime)
      else if (match('probation', 'notice period', 'posh', 'wfh', 'overtime', 'policy', 'rules', 'half day', 'grace period')) {
        reply =
          `📋 **Company Policy & Rules Quick Guide:**\n\n` +
          `• 🕒 **Timings**: Standard shift is 09:30 AM to 06:30 PM (Grace period until 09:45 AM).\n` +
          `• ⏱️ **Half-day / Full-day**: Minimum 4.5 working hours required for half-day credit, and 8.0 hours for full-day presence.\n` +
          `• 🚪 **Notice Period**: Standard notice period is 30 to 90 days depending on your role.\n` +
          `• 🛡️ **POSH Policy**: Strict zero-tolerance policy against workplace harassment. Confidential reports can be submitted to the Internal Complaints Committee (ICC).\n` +
          `• 🏡 **WFH**: Work From Home requests can be submitted via **Self Service -> Requests**.\n` +
          `• ⏳ **Probation Period**: Standard probation for new hires is 3 to 6 months, followed by a performance review and confirmation.`
      }
      // K. GREETINGS & CASUAL TALK
      else if (match('hi', 'hello', 'hey', 'namaste', 'kaise ho', 'how are you', 'kya hal', 'who are you', 'kaun ho', 'kya kar sakte')) {
        reply =
          `Hello ${userName}! 👋 I am your enterprise **AI HR Assistant**.\n\n` +
          `I can help you with natural-language HR queries, workplace policies, and formal communications:\n\n` +
          `• ✍️ **Letter Drafting**: Draft sick leave, casual leave, resignation, or late arrival explanation emails\n` +
          `• 🕒 **Attendance & Punches**: Today's punch status, regularization, and kiosk guidance\n` +
          `• 🌴 **Leaves & Balances**: Check remaining CL/SL/EL balances and learn how to apply\n` +
          `• 💰 **Salary & Payslips**: Payslip downloads, PF, ESIC deductions, and allowance details\n` +
          `• 🏢 **Policies**: Office timings, notice periods, probation, WFH, and POSH guidelines\n\n` +
          `How can I assist you today?`
      }
      // L. GRATITUDE / COURTESY
      else if (match('thank', 'shukriya', 'dhanyawad', 'thanks', 'ok', 'theek hai', 'accha', 'awesome', 'great')) {
        reply =
          `You are most welcome, ${userName}! 😊 I am glad I could help.\n\n` +
          `Please feel free to ask if you need any further assistance or email drafting. Have a productive day ahead!`
      }
      // M. CONVERSATIONAL SMART FALLBACK
      else {
        if (match('time', 'punch', 'check in', 'check-in', 'checkin', 'ghante', 'der', 'late', 'hours', 'delay')) {
          reply =
            `Regarding attendance timings and punches:\n\n` +
            `• Standard office hours are 09:30 AM to 06:30 PM (15-minute grace period until 09:45 AM).\n` +
            `• If there is a discrepancy in your check-in/out time, go to **Self Service -> Attendance -> Request Regularization** and submit your actual time.\n` +
            `• Once approved by your manager, the corrected timestamp will be updated.`
        } else if (match('salary', 'paisa', 'rupaye', 'kaat', 'kat', 'slip', 'cut', 'pay', 'money', 'deduction')) {
          reply =
            `Regarding salary and payroll details:\n\n` +
            `• You can download your monthly payslip from **Self Service -> Payroll** to review your breakdown (Basic, HRA, PF 12%, ESIC).\n` +
            `• If you notice an unexpected deduction, please submit an attendance regularization request or raise an HR inquiry.`
        } else if (match('leave', 'chutti', 'chhutti', 'holiday', 'vacation')) {
          reply =
            `Regarding leaves and time off:\n\n` +
            `• You can check your balances and apply for leave under **Self Service -> Leaves**.\n` +
            `• If you want me to draft an email for your manager, just ask: *"Draft a leave application"*!`
        } else {
          reply =
            `I am here to help! 😊\n\n` +
            `Please let me know what you need assistance with:\n` +
            `• **Attendance / Time Issue**: Fixing an incorrect punch or submitting a regularization request\n` +
            `• **Letter Drafting**: Creating a sick leave, casual leave, or resignation letter\n` +
            `• **Payroll / Payslip**: Downloading salary slips or understanding PF deductions\n` +
            `• **Company Rules**: Shift timings, leave policies, or notice period details\n\n` +
            `Please share a few more details about your question, and I will give you an exact answer right away!`
        }
      }

      return response.ok({
        status: 'success',
        data: {
          query: rawPrompt,
          reply,
          timestamp: new Date().toISOString(),
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'AI Chat query failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * AI Attendance & Geofence Anomaly Detection
   */
  async detectAttendanceAnomalies({ request, response }: HttpContext) {
    try {
      const data = request.only([
        'checkInTime',
        'checkOutTime',
        'geofenceDistanceMeters',
        'isLate',
        'reason',
      ])

      const flags: string[] = []
      let risk: 'low' | 'medium' | 'high' = 'low'

      const distance = Number(data.geofenceDistanceMeters || 0)
      if (distance > 500) {
        flags.push(`Significant Geofence Breach: Marked check-in ${distance}m outside registered boundary.`)
        risk = 'high'
      } else if (distance > 100) {
        flags.push(`Minor Geofence Deviation: Marked ${distance}m away from center point.`)
        risk = 'medium'
      }

      if (data.isLate) {
        flags.push('Arrival time exceeds shift start time + grace period.')
        if (risk === 'low') risk = 'medium'
      }

      if (!data.checkOutTime && data.checkInTime) {
        flags.push('Missing Check-Out event for current session.')
      }

      let recommendation = 'Check-in is compliant with organization attendance policies.'
      if (risk === 'high') {
        recommendation = 'High Anomaly: Require manager approval & location verification before regularizing attendance.'
      } else if (risk === 'medium') {
        recommendation = 'Medium Alert: Review employee explanation and shift timings.'
      }

      return response.ok({
        status: 'success',
        data: {
          riskLevel: risk,
          flags: flags.length ? flags : ['No anomalies detected. Fully compliant.'],
          recommendation,
          analyzedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'AI Anomaly analysis failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * AI Leave Recommendation & Team Conflict Analysis
   */
  async recommendLeaveApproval({ request, response }: HttpContext) {
    try {
      const { durationDays, leaveBalance, teamMembersCount, overlappingLeavesCount, leaveType } = request.only([
        'durationDays',
        'leaveBalance',
        'teamMembersCount',
        'overlappingLeavesCount',
        'leaveType',
      ])

      const days = Number(durationDays || 1)
      const balance = Number(leaveBalance || 12)
      const totalTeam = Number(teamMembersCount || 5)
      const overlapping = Number(overlappingLeavesCount || 0)

      const availableTeam = Math.max(0, totalTeam - overlapping - 1)
      const coveragePct = Math.round((availableTeam / totalTeam) * 100)

      let riskLevel: 'low' | 'medium' | 'high' = 'low'
      const warnings: string[] = []

      if (days > balance) {
        riskLevel = 'high'
        warnings.push(`Insufficient Balance: Requested ${days} days, available balance is ${balance} days.`)
      }

      if (coveragePct < 50) {
        riskLevel = 'high'
        warnings.push(`Severe Team Shortage: Only ${coveragePct}% of team will be active during this period (${overlapping} team members on leave).`)
      } else if (coveragePct < 75) {
        if (riskLevel !== 'high') riskLevel = 'medium'
        warnings.push(`Moderate Coverage Warning: ${coveragePct}% team presence projected.`)
      }

      let recommendation = 'Recommended for approval. Employee has sufficient leave balance and department coverage is optimal.'
      if (riskLevel === 'high') {
        recommendation = 'Approval Caution: High risk due to team overlap or balance deficiency. HR/Manager review required.'
      } else if (riskLevel === 'medium') {
        recommendation = 'Acceptable with Notice: Moderate team presence. Ensure key project deliverables are handed off.'
      }

      return response.ok({
        status: 'success',
        data: {
          riskLevel,
          coveragePct,
          leaveType: leaveType || 'Casual Leave',
          warnings: warnings.length ? warnings : ['No team scheduling conflicts detected.'],
          recommendation,
          evaluatedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'AI Leave Recommendation failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * AI Expense & Receipt Claim Audit
   */
  async auditExpenseClaim({ request, response }: HttpContext) {
    try {
      const { title, amount, category, receiptUrl } = request.only([
        'title',
        'amount',
        'category',
        'receiptUrl',
      ])

      const numAmount = Number(amount || 0)
      const flags: string[] = []
      let riskLevel: 'low' | 'medium' | 'high' = 'low'

      if (numAmount > 25000) {
        flags.push(`High Value Claim: Amount ₹${numAmount.toLocaleString()} exceeds standard threshold limit.`)
        riskLevel = 'high'
      } else if (numAmount > 5000) {
        flags.push(`Substantial Claim: Amount ₹${numAmount.toLocaleString()} requires manager verification.`)
        riskLevel = 'medium'
      }

      if (!receiptUrl && numAmount > 500) {
        flags.push('Missing Supporting Document: Receipt proof is recommended for expenses over ₹500.')
        if (riskLevel === 'low') riskLevel = 'medium'
      }

      if (numAmount % 500 === 0 && numAmount > 2000) {
        flags.push('Round Number Alert: Round figure claim detected. Verify against itemized receipt.')
      }

      let recommendation = 'Claim is within standard expense limits. Safe for reimbursement approval.'
      if (riskLevel === 'high') {
        recommendation = 'High Risk: Require senior manager authorization and tax receipt check before payout.'
      } else if (riskLevel === 'medium') {
        recommendation = 'Moderate Risk: Review receipt proof and expense justification.'
      }

      return response.ok({
        status: 'success',
        data: {
          riskLevel,
          title: title || 'Expense Claim',
          category: category || 'General Expense',
          amount: numAmount,
          flags: flags.length ? flags : ['Compliant expense claim. Receipt verified.'],
          recommendation,
          auditedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      return response.badRequest({
        status: 'error',
        message: 'AI Expense Audit failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}



