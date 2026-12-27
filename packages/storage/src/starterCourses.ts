// packages/storage/src/starterCourses.ts
//
// Courses to start from. Each becomes a draft the business fills in, changes
// and publishes. Anything in [square brackets] is for them to say.
//
// Facts come from the pages listed with each course, last looked up on the date
// shown. Change the date only after checking every one of them again.

import type { Origin } from './courses';
import type { QuizQuestion } from './training';

export interface LessonDraft { title: string; body: string; check?: QuizQuestion }
export interface StarterCourse { id: string; title: string; summary: string; renewMonths?: number; everyone?: boolean; /** Shown before someone relies on it. */ caution?: string; checked: string; sources: Origin['sources']; lessons: LessonDraft[]; quiz: QuizQuestion[] }

const q = (text: string, options: string[], answer: number, why: string): QuizQuestion => ({ q: text, options, answer, why });
const text = (s: string) => s.trim().replace(/\n[ \t]+/g, '\n');

const firstWeek: StarterCourse = {
  id: 'first-week', title: 'Your first week', summary: 'Who we are, how the days work, and who to ask.', everyone: false, checked: '2026-12-27', sources: [],
  lessons: [
    { title: 'Welcome', body: text(`
      Welcome to [your business name]. We're glad you're here.

      ## What we do
      [what your business does, in two sentences]

      ## What matters to us
      [how you like customers to be treated]

      Nobody expects you to know everything this week. The one thing we'd like you to do is ask. A question takes a minute, and a guess can take a day to put right.`) },
    { title: 'Who’s who', body: text(`
      ## Your manager
      [their manager's name and number] is the person to go to first, about anything.

      ## Other people to know
      - **Pay:** [who deals with pay]
      - **First aid:** [your first aider's name]
      - **Keys, alarms and lock-up:** [who has the keys]

      You can find everyone in Biscuit too, in the Employee Hub, under Company Directory.`),
      check: q('You’re stuck on something and your manager is nearby. What’s best?', ['Ask them', 'Guess, and mention it later', 'Leave it for someone else to find'], 0, 'A question takes a minute. Nobody minds.') },
    { title: 'Your day', body: text(`
      - **Start and finish:** [start and finish times]
      - **Breaks:** [when breaks are and how long]
      - **What to wear:** [clothes and safety gear]
      - **Parking, or getting here:** [parking and travel]
      - **Phones:** [your rule on personal phones]

      ## If you're going to be late
      Ring [who to ring if late or ill] as soon as you know. Ringing is better than a text, because then you know somebody has got the message.`),
      check: q('You’re going to be 20 minutes late. What do you do?', ['Say sorry when you arrive', 'Ring as soon as you know', 'Post it in a group chat and hope'], 1, 'If we know, we can move things round. If we don’t, a customer waits.') },
    { title: 'If you’re ill, and time off', body: text(`
      ## If you're ill
      Ring [who to ring if late or ill] by [the time to ring by], on each day you're off unless you've agreed something else. Stay at home if you're not fit to work. If you're off for more than 7 days in a row, we'll need a fit note.

      ## Holiday
      Our holiday year starts on [when your holiday year starts]. Ask for time off in Biscuit: Employee Hub, then Holiday & leave. You can see how much you have left there. Wait until it's agreed before you book flights.

      ## Something at home
      If there's an emergency with someone who depends on you, tell us and go. We'll sort out the rest afterwards.`),
      check: q('When is it safe to book your flights?', ['When you’ve asked for the leave', 'When the leave has been agreed', 'When a colleague says it’ll be fine'], 1, 'Someone else may already be off that week.') },
    { title: 'Staying safe here', body: text(`
      Your manager will walk you round and show you these. Don't finish this lesson until you've seen them for yourself.

      - **Ways out:** [where the fire exits are]
      - **Where we meet if there's a fire:** [the meeting point]
      - **First aid box:** [where the first aid box is]
      - **Accident book:** [where accidents are written down]

      ## If something looks wrong
      Tell [who to tell about a danger] straight away, even if you're not sure. That includes near misses, where nobody was hurt this time.

      If you haven't been shown how to use something safely, don't use it. Saying so is part of the job.

      This is a start. It isn't all the health and safety training you'll need.`),
      check: q('You nearly slipped on a wet floor, but you’re fine. What do you do?', ['Nothing, because nobody was hurt', 'Tell someone and keep others off it', 'Write it down at the end of the week'], 1, 'The next person might not be so lucky.') },
  ],
  quiz: [
    q('What’s the first thing to do if the fire alarm goes off?', ['Finish what you’re doing', 'Leave by the nearest way out and go to the meeting point', 'Fetch your things'], 1, 'Leave everything. Things can be replaced.'),
    q('You’re asked to use a machine nobody has shown you. What do you do?', ['Watch a video and have a go', 'Say you haven’t been shown how yet', 'Do it slowly'], 1, 'Nobody will think less of you.'),
    q('How do you ask for holiday?', ['In Biscuit, under Holiday & leave', 'Tell someone at lunch', 'Just don’t come in'], 0, 'That way it’s written down and your balance stays right.'),
    q('You wake up ill. What do you do?', ['Ring in before work starts', 'Send a message when you feel better', 'Come in anyway'], 0, 'Then the day can be planned without you.'),
    q('Who do you go to first with a question?', ['Your manager', 'A customer', 'Nobody, in your first week'], 0, 'They’d much rather be asked.'),
  ],
};

const scams: StarterCourse = {
  id: 'scams', title: 'Spotting scams', summary: 'Fake invoices, changed bank details and messages that hurry you, and what to do about them.', renewMonths: 12, everyone: true, checked: '2026-12-27',
  sources: [
    { name: 'Report Fraud: should I report?', url: 'https://www.reportfraud.police.uk/should-i-report-to-report-fraud/' },
    { name: 'National Cyber Security Centre: small organisations guide', url: 'https://www.ncsc.gov.uk/collection/small-organisations-guide-to-cyber-security/secure-your-important-online-accounts' },
    { name: 'Oxfordshire Trading Standards: how to report a scam', url: 'https://www.oxfordshire.gov.uk/business/trading-standards/fraud-scams-and-cybercrime/how-report-scam' },
  ],
  lessons: [
    { title: 'How they work', body: text(`
      A scam message wants you to do something quickly, before you've thought about it. Nearly all of them use the same few tricks:

      - **Hurry:** "This must be paid by 4 pm."
      - **Fear:** "Your account will be closed."
      - **Someone important:** the boss, the bank, HMRC, the police.
      - **Secrecy:** "Don't mention this to anyone yet."

      A good logo and perfect spelling prove nothing. Anyone can copy a logo, and spelling mistakes are much rarer than they used to be.

      ## The one habit that helps most
      **Stop, and check another way.** If it came by email, ring. If it was a phone call, put the phone down and ring back. Use a number you already had, never one from the message.`),
      check: q('An email looks perfect: right logo, no spelling mistakes. What does that tell you?', ['It’s real', 'Not much', 'It’s from a big company'], 1, 'Both are easy to copy. Checking another way is what counts.') },
    { title: 'Changed bank details', body: text(`
      This is one of the most expensive scams there is for a small business. A supplier you know writes to say their bank details have changed. The next invoice goes to a criminal.

      It can come from the supplier's real email address, because somebody has broken into it. The invoice can be a real one with only the account number altered.

      ## What to do, every time
      1. Don't reply to the message, and don't ring the number in it.
      2. Ring the supplier on a number you already had.
      3. Ask someone you know there to read out the new details.
      4. If you can't reach them, wait. A late payment can be put right.

      Biscuit holds payments to new or changed details until someone has confirmed them. If it stops you, that's why.

      Here, the person who can agree a change of bank details is [who agrees changes to bank details].`),
      check: q('A supplier’s usual email address sends new bank details. What next?', ['Change them, because the address is right', 'Reply and ask if it’s really them', 'Ring them on a number you already had'], 2, 'If their email has been broken into, the criminal answers your reply.') },
    { title: 'A message from the boss', body: text(`
      "I'm in a meeting and can't talk. Can you buy five £100 gift cards and send me the codes? I'll pay you back."

      It says it's from your boss. It may even be your boss's name, picture or voice, because voices can be copied now.

      - Nobody here will ever ask you to buy gift cards by message, or to keep a payment secret.
      - If a request for money or passwords is out of the ordinary, ring the person or go and see them.
      - You will never be in trouble for checking. That includes checking with [the owner or manager's name].`),
      check: q('Your boss rings from a new number, sounding just right, and wants an urgent payment. What do you do?', ['Pay it, because you know the voice', 'Hang up and ring their usual number', 'Ask them to email it instead'], 1, 'Voices can be copied, and so can emails.') },
    { title: 'Links, passwords and calls', body: text(`
      ## Links and files
      If you weren't expecting it, don't open it. Go to the website yourself, the way you normally would.

      ## Signing in
      - Use a passkey where you're offered one. It can't be typed into a fake website.
      - Where you can't, use a different password for each account, and turn on 2-step verification.
      - **A code sent to your phone is for you alone.** Nobody real will ever ring and ask you to read it out.

      ## Calls
      Your bank will never ask you to move money to keep it safe. Someone who says they're from Microsoft and wants to "fix" your computer isn't.

      Not sure about a message or call? Biscuit has a Scam check, under More. It finds warning signs. It can't tell you something is safe.`),
      check: q('Someone from “the bank” rings and asks for the code you’ve just been texted. What do you do?', ['Read it out', 'Read out half of it', 'Put the phone down'], 2, 'That code is how they get in.') },
    { title: 'If it goes wrong', body: text(`
      It happens to careful people. What matters is how fast you say so, because the first hour is when money can sometimes be stopped.

      1. **Tell [who to tell about a scam] now.** Don't wait to be sure, and don't try to fix it first.
      2. **If money has gone, ring the bank** on the number on the card, or on 159.
      3. **If you typed in a password,** change it, starting with your email.
      4. **Report it** to Report Fraud at reportfraud.police.uk or on 0300 123 2040. In Scotland, ring the police on 101.

      ## If nobody fell for it
      Forward scam emails to report@phishing.gov.uk, and scam texts to 7726.

      Nobody here will be blamed for owning up. People hide things when they're afraid of being shouted at, and that's what criminals count on.`),
      check: q('You clicked a link and typed your password. Now you’re not sure about it. What’s best?', ['Wait and see if anything happens', 'Tell someone straight away and change the password', 'Delete the email'], 1, 'The faster you say so, the less they can do.') },
  ],
  quiz: [
    q('Which of these is a warning sign?', ['It wants you to hurry', 'It asks you to keep it quiet', 'Both of those'], 2, 'Hurry and secrecy stop you checking.'),
    q('What’s the safest way to check new bank details?', ['Ring a number you already had', 'Ring the number on the new invoice', 'Look at the logo'], 0, 'The number on a fake invoice goes to the criminal.'),
    q('A text says you’ve missed a delivery and there’s £1.45 to pay. You weren’t expecting anything. What do you do?', ['Pay it, it’s only £1.45', 'Forward it to 7726 and delete it', 'Reply STOP'], 1, 'They want your card details, not £1.45.'),
    q('Who might ask you to read out a sign-in code?', ['Your bank', 'IT support', 'Only a scammer'], 2, 'No real company needs it.'),
    q('Money has gone to the wrong account. What’s first?', ['Email the supplier', 'Ring the bank straight away', 'Finish the paperwork'], 1, 'The sooner the bank knows, the better the chance of stopping it.'),
    q('Your boss messages from a new number asking for gift cards. What is it?', ['A normal request', 'Almost certainly a scam', 'A test you should pass by buying them'], 1, 'Once someone has the codes, the money is very hard to get back.'),
  ],
};

const gdpr: StarterCourse = {
  id: 'gdpr', title: 'Looking after people’s information (GDPR)', summary: 'What counts as personal information, how to handle it, and what to do when someone asks for theirs or something goes wrong.', renewMonths: 12, everyone: true, checked: '2026-12-27',
  caution: 'Based on the Information Commissioner’s guidance, but nobody legally qualified has checked it. Ask someone who is before you rely on it, above all if you hold health records or information about children.',
  sources: [
    { name: 'ICO: a guide to subject access', url: 'https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/subject-access-requests/a-guide-to-subject-access/' },
    { name: 'ICO: personal data breaches, a guide', url: 'https://ico.org.uk/for-organisations/guide-to-dp/guide-to-the-uk-gdpr/personal-data-breaches' },
    { name: 'ICO: 72 hours, how to respond to a breach', url: 'https://ico.org.uk/for-organisations/advice-for-small-organisations/personal-data-breaches/72-hours-how-to-respond-to-a-personal-data-breach/' },
    { name: 'ICO: what to do when you receive a complaint', url: 'https://ico.org.uk/for-organisations/how-to-deal-with-data-protection-complaints/what-do-we-do-when-we-receive-a-complaint' },
    { name: 'ICO: what to include in your training', url: 'https://ico.org.uk/for-organisations/advice-for-small-organisations/training-and-resources/do-you-know-what-to-include-in-your-data-protection-training/' },
  ],
  lessons: [
    { title: 'What it’s about', body: text(`
      The UK GDPR and the Data Protection Act are the rules on using information about people. They cover a business of any size, and everyone who works in one.

      ## What counts
      **Personal data** is anything about a living person you could work out the identity of. For us that includes:

      - names, addresses, phone numbers and emails
      - what somebody bought, owes or complained about
      - photos of someone, or of the inside of their home
      - notes you've written about them, and messages about them to a colleague

      It counts on paper, on your phone and in a group chat, as well as in Biscuit.

      ## Some of it needs extra care
      Health, race, religion, politics, trade union membership, sex life or sexual orientation, and fingerprints or face scans used to identify someone. Don't write any of this down unless [who looks after data protection here] has said we need it.`),
      check: q('Which of these is personal data?', ['A customer’s phone number', 'A note saying a named customer was rude', 'Both'], 2, 'Notes about people count, and they can ask to see them.') },
    { title: 'Six habits', body: text(`
      1. **Only look at what you need for the job.** Looking someone up because you're curious isn't allowed, and can be a crime.
      2. **Use it for what it was given for.** An address given for a delivery isn't there for you to send a birthday card.
      3. **Don't collect more than we need.** If you can't say why we'd want it, don't ask.
      4. **Keep it right.** If someone moves, change it now.
      5. **Don't keep it for ever.** Ours is kept for [how long you keep customer records]. Don't keep copies of your own.
      6. **Keep it safe.** That's the next lesson.

      ## Marketing
      If somebody asks us to stop sending them offers, we stop. No exceptions, and no "one last email". Mark it in Biscuit straight away.

      ## Write notes as if they'll read them
      They have a right to ask for them. Stick to what happened.`),
      check: q('A friend asks if their neighbour is one of our customers. What do you say?', ['Yes or no, but no details', 'That you can’t talk about customers', 'You look it up first'], 1, 'Even saying yes gives something away.') },
    { title: 'Keeping it safe', body: text(`
      - Lock your screen when you walk away, every time.
      - Never share your sign-in, even with a colleague you trust.
      - Put a PIN or fingerprint on any phone you use for work.
      - Don't leave paperwork, laptops or phones on show in a van or car.
      - Shred paper with names on. Don't put it in the ordinary bin.

      ## Emails
      Most mistakes are ordinary ones. Before you press send, check **who it's going to**, because the computer often guesses the wrong person, and **what's attached**. When you're writing to several customers, put them in Bcc so they can't see each other's addresses.

      ## On the phone
      People do ring up pretending to be someone else. Before you give anything out, make sure who you're talking to. Here, we do that by [how you check who's calling].

      ## AI tools and apps
      Don't paste customers' details into a chatbot, or any app, unless [who looks after data protection here] has agreed it.`),
      check: q('You’re emailing 12 customers about a closure. How do you address it?', ['All 12 in To', 'All 12 in Cc', 'All 12 in Bcc'], 2, 'Otherwise all 12 get each other’s addresses.') },
    { title: 'When someone asks for their information', body: text(`
      Anybody can ask us what we hold about them, and get a copy. It's called a **subject access request**.

      They don't have to use those words, or put it in writing. "What have you got on me?" at the front door counts. So does a message on social media.

      **We have one month to answer,** counted from when they asked, and not from when you passed it on.

      ## What you do
      1. Say that you'll pass it on. Don't refuse, and don't promise anything.
      2. Write down who asked, when, what for, and how to reach them.
      3. Tell [who looks after data protection here] the same day.
      4. Don't delete or change anything about them.

      ## Complaints
      If someone's unhappy about how we've used their information, that's a data protection complaint. By law we have to let them know we've had it within 30 days, look into it, and tell them the outcome. Pass it on the same day, however small it sounds.

      People can also ask us to correct something, delete it, or stop using it. Do the same: write it down, and pass it on.`),
      check: q('A customer says, “I want to see everything you’ve got about me.” What do you do?', ['Ask them to put it in writing', 'Pass it on today', 'Say it isn’t allowed'], 1, 'It already counts, and the month has started.') },
    { title: 'When something goes wrong', body: text(`
      A **data breach** is when personal data is lost, destroyed, changed or seen by someone who shouldn't have it. Most are small and accidental:

      - an invoice sent to the wrong person
      - a phone left on a train
      - a customer list with everyone in Cc
      - a colleague looking up somebody they know

      ## What you do
      1. **Tell [who looks after data protection here] straight away.** Any time of day, and even if you're not sure it counts.
      2. Say what happened, when, whose information it was, and who has it now.
      3. If it was an email, don't try to handle it alone. They may want to ask the person to delete it.

      ## Why the hurry
      If people could be harmed by it, the business has to tell the Information Commissioner within **72 hours** of finding out, wherever that's possible. Weekends count. It's for [who looks after data protection here] to decide whether it needs reporting, and they can't if they don't know.

      You won't be in trouble for telling us quickly. Hiding it is what makes it serious.`),
      check: q('It’s Friday evening and you’ve emailed a quote to the wrong customer. When do you say so?', ['On Monday', 'Now', 'Only if they complain'], 1, 'The 72 hours don’t stop for the weekend.') },
  ],
  quiz: [
    q('Who has to follow these rules?', ['Only big companies', 'Only the owner', 'Everyone who works here'], 2, 'They cover businesses of every size, and everyone in them.'),
    q('How long do we have to answer someone who asks for their information?', ['One month', 'A year', 'As long as it takes'], 0, 'It’s counted from the day they asked.'),
    q('A customer asks for their information while you’re fixing their boiler. Does it count?', ['No, it has to be in writing', 'Yes', 'Only if they say “GDPR”'], 1, 'They can ask anyone here, in any words.'),
    q('Which of these is a data breach?', ['Losing a work phone with customers’ numbers on it', 'Sending an invoice to the wrong person', 'Both'], 2, 'Report either one straight away.'),
    q('You think you’ve made a mistake but aren’t sure it’s a breach. What do you do?', ['Tell someone now', 'Look it up at the weekend', 'Wait to see if anyone notices'], 0, 'Deciding whether it counts isn’t your job. Saying so is.'),
    q('Someone asks to stop getting our offers. What do you do?', ['Send one last offer', 'Stop, and mark it in Biscuit', 'Ask them why first'], 1, 'They don’t need a reason.'),
    q('You wonder what an old school friend owes us. Can you look?', ['Yes, you have access', 'Only if you don’t tell anyone', 'No, not unless the job needs it'], 2, 'Being able to open something isn’t a reason to.'),
    q('What’s fine to put in a customer’s notes?', ['“Prefers mornings. Dog in the garden.”', '“Seems depressed.”', '“Nightmare customer, avoid.”'], 0, 'Stick to what helps with the work, and what you’d be happy for them to read.'),
  ],
};

const biscuit: StarterCourse = {
  id: 'biscuit', title: 'Using Biscuit', summary: 'Finding your way round: customers, quotes, jobs, invoices, and asking for time off.', everyone: false, checked: '2026-12-27', sources: [],
  lessons: [
    { title: 'Finding your way round', body: text(`
      Biscuit is where we keep our customers, work and money. It runs in your web browser, on a computer or a phone.

      Across the top, or the bottom on a phone, are the things used most: **Customers**, **Quotes**, **Invoices**, **Money**, **Tasks** and **More**. Everything else is under More. You might not have all of these, because some people see their department's screens instead.

      ## Two things to know
      - **It works without the internet.** What you do is kept on your device, and goes to everyone else when you're back online. If you've been offline all day, open Biscuit somewhere with a signal before you finish.
      - **It belongs to the device you're on.** Don't clear your browser's data, and don't sign in on someone else's computer without asking.

      ## Try it
      Open Biscuit in another tab, press More, and have a look at what's there. Looking doesn't change anything.`),
      check: q('You’ve been working with no signal all day. What should you do before you finish?', ['Clear the browser', 'Open Biscuit where there’s a signal', 'Write it all out on paper'], 1, 'That’s when your work reaches everyone else.') },
    { title: 'Customers', body: text(`
      ## Look before you add
      Search for them first by name, email or phone. Two records for one person means half their history is always missing.

      ## Open one
      Press their name to see everything in one place: how to reach them, what they've had, what they owe and what was said.

      ## After you've spoken to them
      Write a note while you still remember it. Say what was agreed and what happens next. The next person to pick up the phone will thank you.

      Notes are about real people, and they can ask to read them. Keep to what happened.`),
      check: q('Someone new rings. What do you do before adding them?', ['Search for them', 'Add them straight away', 'Ask for their date of birth'], 0, 'They may already be there under a different spelling.') },
    { title: 'Quotes and jobs', body: text(`
      ## Quotes
      Under Quotes, choose the customer, add a line for each thing, and check the VAT and the total before it goes. A bigger discount may need someone to agree it. Biscuit tells you when it does.

      Once a customer says yes, don't change the quote. Ask, and we'll make a new one.

      ## Jobs
      Jobs are under More, then Jobs. On the day:

      1. Open the job for the address and phone number.
      2. Press **Start the job**.
      3. Take photos before you touch anything, and again when you've finished.
      4. Finish it: how long it took, what you did, what you used, and their signature if we want one.

      Put down the real time, even if it took twice as long as planned. That's how we get the next price right.`),
      check: q('A job planned for 2 hours took 4. What do you put?', ['2, so nobody asks', '4', '3, to be fair'], 1, 'Honest times are how the next quote comes out right.') },
    { title: 'Invoices and money', body: text(`
      Not everyone here does invoices. If you do:

      - **Check before you issue.** Once an invoice is issued it can't be edited, because it's part of our accounts. A mistake is put right with a credit note.
      - **Don't record a payment until it's arrived.** "It's on its way" isn't a payment.
      - **A new bank account for a supplier has to be confirmed** by ringing a number we already had. Biscuit holds the payment until it has been.

      If a figure looks wrong, say so before you change anything. [who looks after invoices and money] can help.`),
      check: q('You spot a mistake on an invoice you’ve already issued. How is it put right?', ['Edit it', 'With a credit note', 'Delete it'], 1, 'Issued invoices are part of the accounts, so they aren’t changed.') },
    { title: 'Your own things', body: text(`
      ## Time off
      More, then **Rota, leave, handbook and training**, then **Holiday & leave**. Biscuit works out the days, and shows when it's been agreed.

      ## Tasks
      Things you need to do are under **Tasks**. Tick them off as you go, so nobody chases you for something you've done.

      ## Not sure about a message?
      More, then **Scam check**. Paste it in to see the warning signs. If you're still not sure, ask.

      ## Stuck?
      Ask [who to ask about Biscuit]. If something looks broken, take a picture of the screen before you close it. That's the most useful thing you can send.`),
      check: q('Something in Biscuit looks broken. What helps most?', ['Closing it quickly', 'A picture of the screen', 'Trying it ten more times'], 1, 'Then whoever fixes it can see what you saw.') },
  ],
  quiz: [
    q('Where are the screens you can’t see along the main menu?', ['Under More', 'In your emails', 'They’ve been deleted'], 0, 'More has everything else you can use.'),
    q('What’s the trouble with adding the same customer twice?', ['Nothing', 'Their history is split in two', 'It costs more'], 1, 'Search first, every time.'),
    q('When do you take the “before” photos on a job?', ['Before you touch anything', 'When you’ve finished', 'Only if something breaks'], 0, 'You can’t go back for them.'),
    q('A customer says they paid this morning, but it isn’t in the bank yet. Do you record it?', ['Yes, take their word', 'No, wait until it arrives', 'Record half'], 1, 'Otherwise we’d stop asking for money we haven’t had.'),
    q('Where do you ask for time off?', ['Holiday & leave', 'Quotes', 'Scam check'], 0, 'It works out the days for you.'),
  ],
};

export const STARTER_COURSES: StarterCourse[] = [firstWeek, scams, gdpr, biscuit];
