// packages/storage/src/starterCourses.ts
//
// Courses to start from. Each becomes a draft the business fills in, changes
// and publishes. Anything in [square brackets] is for them to say.
//
// Facts come from the pages listed with each course, last looked up on the date
// shown. Change the date only after checking every one of them again.

import { inUK } from './country';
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

      You can find everyone in Biscuit CRM too, in the Employee Hub, under Company Directory.`),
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
      Our holiday year starts on [when your holiday year starts]. Ask for time off in Biscuit CRM: Employee Hub, then Holiday & leave. You can see how much you have left there. Wait until it's agreed before you book flights.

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
    q('How do you ask for holiday?', ['In Biscuit CRM, under Holiday & leave', 'Tell someone at lunch', 'Just don’t come in'], 0, 'That way it’s written down and your balance stays right.'),
    q('You wake up ill. What do you do?', ['Ring in before work starts', 'Send a message when you feel better', 'Come in anyway'], 0, 'Then the day can be planned without you.'),
    q('Who do you go to first with a question?', ['Your manager', 'A customer', 'Nobody, in your first week'], 0, 'They’d much rather be asked.'),
  ],
};

const respect: StarterCourse = {
  id: 'respect', title: 'Respect at work', summary: 'Bullying, harassment and discrimination: what they are, what to do if it happens to you or you see it, and how to put it right.', renewMonths: 12, everyone: true, checked: '2026-12-28',
  caution: 'Based on Acas and government guidance, including the rules on harassment that changed on 30 October 2026, but nobody legally qualified has checked it. It’s for England, Scotland and Wales. Employers have to take all reasonable steps to prevent sexual harassment, and a course is only one of them. You also need a policy, a look at where the risks are, and more than one person people can tell.',
  sources: [
    { name: 'Acas: Employment Rights Act 2025, what’s changed', url: 'https://www.acas.org.uk/employment-rights-act-2025' },
    { name: 'Acas: discrimination and the law', url: 'https://www.acas.org.uk/discrimination-and-the-law' },
    { name: 'Acas: bullying at work', url: 'https://www.acas.org.uk/bullying-at-work' },
    { name: 'Acas: sexual harassment', url: 'https://www.acas.org.uk/sexual-harassment' },
    { name: 'Acas: preventing sexual harassment, for employers', url: 'https://www.acas.org.uk/sexual-harassment/steps-for-employers-to-prevent-sexual-harassment' },
    { name: 'Acas: if you’ve been sexually harassed at work', url: 'https://www.acas.org.uk/sexual-harassment/if-youve-been-sexually-harassed-at-work' },
    { name: 'Acas: witnessing sexual harassment', url: 'https://www.acas.org.uk/sexual-harassment/witnessing-sexual-harassment' },
    { name: 'Acas: reasonable adjustments', url: 'https://www.acas.org.uk/reasonable-adjustments' },
    { name: 'GOV.UK: harassment by customers and others', url: 'https://www.business.gov.uk/campaign/employment-changes/employers/workplace-sexual-harassment-and-third-party-harassment/' },
    { name: 'GOV.UK: time limits for a tribunal', url: 'https://www.gov.uk/employment-tribunals/claim' },
    { name: 'NHS: help after rape and sexual assault', url: 'https://www.nhs.uk/live-well/sexual-health/help-after-rape-and-sexual-assault/' },
    { name: 'NHS inform: sexual assault self-referral phone service, Scotland', url: 'https://www.nhsinform.scot/turn-to-sarcs/7-days-and-under/about-the-sexual-assault-self-referral-phone-service/' },
    { name: 'Rape Crisis Scotland: helpline', url: 'https://www.rapecrisisscotland.org.uk/help-helpline' },
  ],
  lessons: [
    { title: 'What we expect', body: text(`
      Everyone here should be able to come to work without dreading it. That goes for the newest person and the owner, and for customers and suppliers too.

      In practice it means:

      - talk to people the way you'd want someone to talk to your family
      - disagree about the work, not about the person
      - if someone asks you to stop, stop
      - include people, and don't leave someone out on purpose

      ## Where it counts
      On site, in the van, in customers' homes, in group chats and at the Christmas do. A message sent on your own phone on a Sunday counts too, if it's to or about someone you work with.

      ## "It was only a joke"
      People can laugh along because they feel they have to. What counts is how it lands, as well as how you meant it. If you'd be uncomfortable seeing it read out in front of everyone, don't say it.

      Our policy is at [where your policy on bullying and harassment is].

      Some of this course describes behaviour that's upsetting to read about. If it's close to home, take your time, or do it with someone.`),
      check: q('You made a joke, and a colleague looked upset. You meant no harm. What’s best?', ['Tell them to lighten up', 'Say sorry, and don’t do it again', 'Explain why it was funny'], 1, 'A quick, real apology puts most things right.') },
    { title: 'Bullying', body: text(`
      Bullying is behaviour that frightens, insults or humiliates someone, or uses power to put them down. It can happen once or go on for months. It can come from a boss, a colleague, or someone in your own team.

      ## What it can look like
      - shouting at someone, or mocking them in front of others
      - picking at everything one person does
      - spreading rumours
      - leaving someone out on purpose
      - always giving the same person the worst jobs, to punish them
      - posting something humiliating about them

      People don't always realise they're doing it. It can still be bullying.

      ## What it isn't
      Being told, fairly and in private, that something needs to improve isn't bullying. Nor is being asked to do your job. The difference is in how it's done, and whether everyone's treated the same.

      Compare "This joint isn't tight enough. Let me show you" with "Are you thick?" in front of a customer.

      ## Is it against the law?
      There's no law against bullying itself. When it's linked to who someone is, it can be unlawful, and that's the next lesson. We won't put up with it either way.`),
      check: q('Which of these is bullying?', ['Showing someone in private how to fix a mistake', 'Making fun of someone’s mistakes in front of the team', 'Asking someone to be on time'], 1, 'Correcting work is fine. Humiliating someone isn’t.') },
    { title: 'Discrimination', body: text(`
      The Equality Act protects people from being treated badly because of:

      - age
      - disability
      - gender reassignment
      - marriage or civil partnership
      - pregnancy or maternity
      - race, which includes colour, nationality and where your family's from
      - religion or belief, or having none
      - sex
      - sexual orientation

      Everybody has some of these, so it protects everybody.

      ## Four kinds
      - **Treating someone worse because of one.** Not giving a job to a woman because "it's heavy work".
      - **A rule for everyone that's unfair to some,** with no good reason. "Everybody works Saturdays" can be hard on someone whose religion rests that day.
      - **Harassment.** Unwanted behaviour linked to one of these that humiliates or offends someone, or makes work feel hostile. Nicknames about where someone's from are an example.
      - **Punishing someone for complaining,** or for backing up someone who did. It's called victimisation, and it's unlawful even if the complaint turns out to be mistaken, as long as it was honest.

      It can be discrimination even if nobody meant it.

      ## Disabled people
      If someone's disabled, the business has to make **reasonable adjustments**: different hours, a different chair, instructions in writing. Many disabilities can't be seen. If you need something changed, ask [who to ask about adjustments]. You don't pay for it.

      ## Customers too
      The same law protects the people we serve. We don't turn someone away, or treat them worse, because of who they are.`),
      check: q('Someone speaks up for a colleague who’s complained, and then gets all the worst shifts. What is that?', ['Bad luck', 'Victimisation, and it’s unlawful', 'Fair, they caused trouble'], 1, 'The law protects people who complain and people who back them up.') },
    { title: 'Sexual harassment', body: text(`
      Sexual harassment is **unwanted behaviour of a sexual nature** that takes away someone's dignity, or makes work frightening, humiliating or offensive. It can happen to anyone, and be done by anyone. Once is enough.

      ## It includes
      - remarks about someone's body or clothes
      - questions about their sex life, and sexual jokes
      - sharing sexual pictures, including ones made with AI
      - touching, hugging or standing too close when it isn't wanted
      - asking someone out again after they've said no
      - treating someone worse because they turned you down

      Sexual assault and rape are crimes as well.

      It doesn't matter that nobody objected, or that "it's always been like that here". Saying nothing isn't saying yes.

      ## The law
      Since 30 October 2026, employers have to take **all reasonable steps** to stop it happening. The business can also be responsible when it's done by **customers, clients or anyone else you meet through work**.

      So if a customer does it, you don't have to put up with it to keep the job. **Leave, and tell us.** We'd rather lose the customer.

      Here, these are the times to take most care: [when people here are most at risk, such as alone in customers’ homes or at work parties].`),
      check: q('A good customer keeps making sexual remarks to you while you work in their house. What do you do?', ['Put up with it, they’re a good customer', 'Leave, and tell us', 'Joke back so it isn’t awkward'], 1, 'No customer is worth that, and we have to deal with it.') },
    { title: 'If it happens to you', body: text(`
      It isn't your fault, and there's no single right way to deal with it. **If you're in danger, get away and ring 999.**

      ## You can
      - **Tell them to stop,** if you feel safe to. "Don't speak to me like that" is enough. You don't have to do this first.
      - **Write it down:** what happened, when, where, who was there. Keep any messages.
      - **Tell [who to tell about bullying or harassment].** If they're part of the problem, or you'd rather not, tell [someone else to tell]. Take somebody with you if it helps.
      - **Make a formal complaint,** called a grievance, if talking hasn't worked or it's too serious for that.

      Do it as soon as you can. If it was a while ago, tell us anyway.

      ## What we'll do
      We'll listen, take it seriously, look into it quickly and be fair to everyone. We'll only tell people who need to know. We can't always promise to keep it secret, because sometimes we have to act to keep people safe. You won't be treated worse for telling us.

      ## Help from outside
      - **Acas**, free advice about anything at work: 0300 123 1100, Monday to Friday.
      - **Equality Advisory and Support Service**, about discrimination: 0808 800 0082.
      - **After a sexual assault**, the 24-hour support line for England and Wales is 0808 500 2222. In Scotland, Rape Crisis Scotland is on 08088 01 03 02, 5pm to midnight every day. If it was in the last 7 days and you're 16 or over, NHS Scotland can arrange care at any hour on 0800 148 88 88. The NHS website for where you live lists places that can help. Telling the police is your choice. If you're in danger now, ring 999.

      If you're thinking about an employment tribunal, there's a time limit. It's usually 6 months, less a day, and 3 months for anything before October 2026. **You have to tell Acas first, inside that time,** so ring them early.`),
      check: q('The person you’re meant to tell is the person who’s doing it. What do you do?', ['Keep quiet', 'Tell the other person named here, or ring Acas', 'Wait until they leave'], 1, 'That’s why there’s more than one person to tell.') },
    { title: 'If you see it, or it’s you', body: text(`
      ## If you see it
      Most people who are being picked on notice who said nothing.

      - **Step in if it's safe.** It needn't be a showdown. "Come on, that's enough", or asking the person to give you a hand with something, often breaks it up.
      - **Check on them afterwards.** "I saw that. Are you all right? What would you like to happen?"
      - **Write down what you saw** while it's fresh.
      - **Tell [who to tell about bullying or harassment].** Ask them first how they feel about it if you can. You don't need their permission to report it, and if somebody's at risk, don't wait.

      ## If someone says it's you
      It's horrible to hear. What you do next matters more than what you meant.

      1. Listen. Don't argue about whether they should be upset.
      2. Say sorry, and stop.
      3. Don't try to find out who complained, and don't take it out on anyone.
      4. If there's a formal complaint, you'll be told what's been said and get to give your side.

      ## If you're in charge of people
      If someone tells you about it, it's now yours to deal with. Thank them, write it down and pass it on the same day. Don't say "that's just how he is", don't promise to keep it secret, and don't wait for it to be put in writing.`),
      check: q('You overhear a colleague being mocked for their accent. Later they look fed up. What’s a good start?', ['Say nothing, it isn’t your business', 'Ask if they’re all right, and what they’d like to happen', 'Tell the whole team about it'], 1, 'It shows them they’re not on their own, and lets them have a say.') },
  ],
  quiz: [
    q('Where do these rules apply?', ['Only in the workplace', 'Only in working hours', 'Anywhere to do with work, including parties and group chats'], 2, 'If it’s with or about people you work with, it counts.'),
    q('Someone says, “I was only joking.” Does that make it all right?', ['Yes, if others laughed', 'No, how it lands matters too', 'Yes, if they say it nicely'], 1, 'It can be harassment even if nobody meant harm.'),
    q('Which of these is a fair way to manage someone?', ['Telling them in private what needs to improve', 'Shouting so everyone learns from it', 'Ignoring them until they get it right'], 0, 'Clear, private and about the work.'),
    q('How many times does it have to happen to be sexual harassment?', ['Three', 'Once is enough', 'It has to go on for a month'], 1, 'One serious thing is enough.'),
    q('A customer harasses you. Who has to do something about it?', ['Nobody, they don’t work here', 'You, on your own', 'The business'], 2, 'Since October 2026 it can be held responsible for what customers do.'),
    q('You need instructions written down because you’re dyslexic. What can you do?', ['Ask for it. The business may have to do it', 'Keep it to yourself', 'Pay someone to help'], 0, 'It’s a reasonable adjustment, and it doesn’t cost you anything.'),
    q('What’s the best thing to write down?', ['How annoyed you are', 'What happened, when, where and who was there', 'Nothing, in case it’s found'], 1, 'Facts written on the day are worth a lot later.'),
    q('A colleague tells you, their supervisor, that they’re being harassed. They ask you to keep it secret. What do you say?', ['“I promise.”', '“I can’t promise that, but I’ll only tell who I have to.”', '“Put it in writing first.”'], 1, 'You may have to act to keep people safe, so don’t promise what you can’t do.'),
    q('Someone complains about you, and you’re sure they’re wrong. What do you do?', ['Find out who else agrees with them', 'Give your side when you’re asked, and leave them alone', 'Stop talking to them, and swap their shifts'], 1, 'Taking it out on them is unlawful, whoever was right.'),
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

      Biscuit CRM holds payments to new or changed details until someone has confirmed them. If it stops you, that's why.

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

      Not sure about a message or call? Biscuit CRM has a Scam check, under More. It finds warning signs. It can't tell you something is safe.`),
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

      It counts on paper, on your phone and in a group chat, as well as in Biscuit CRM.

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
      If somebody asks us to stop sending them offers, we stop. No exceptions, and no "one last email". Mark it in Biscuit CRM straight away.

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
    q('Someone asks to stop getting our offers. What do you do?', ['Send one last offer', 'Stop, and mark it in Biscuit CRM', 'Ask them why first'], 1, 'They don’t need a reason.'),
    q('You wonder what an old school friend owes us. Can you look?', ['Yes, you have access', 'Only if you don’t tell anyone', 'No, not unless the job needs it'], 2, 'Being able to open something isn’t a reason to.'),
    q('What’s fine to put in a customer’s notes?', ['“Prefers mornings. Dog in the garden.”', '“Seems depressed.”', '“Nightmare customer, avoid.”'], 0, 'Stick to what helps with the work, and what you’d be happy for them to read.'),
  ],
};

const safety: StarterCourse = {
  id: 'safety', title: 'Staying safe at work', summary: 'The dangers that hurt people most, what to do about them, and what to do if someone’s hurt.', renewMonths: 12, everyone: true, checked: '2026-12-28',
  caution: 'Based on the Health and Safety Executive’s guidance, but no health and safety professional has checked it. It covers the basics for any workplace in England, Scotland or Wales. It doesn’t replace your risk assessment, showing people the job, or the training some work needs, such as working at height, asbestos, forklifts or first aid.',
  sources: [
    { name: 'HSE: health and safety law, what you need to know', url: 'https://www.hse.gov.uk/pubns/books/lawleaflet.htm' },
    { name: 'HSE: the most common injuries at work', url: 'https://www.hse.gov.uk/statistics/causinj/overview.htm' },
    { name: 'HSE: good handling technique', url: 'https://www.hse.gov.uk/msd/manual-handling/good-handling-technique.htm' },
    { name: 'HSE: using ladders safely', url: 'https://www.hse.gov.uk/work-at-height/ladders/types-of-ladder.htm' },
    { name: 'HSE: when to use a ladder', url: 'https://www.hse.gov.uk/work-at-height/ladders/when-how-to-use-ladders-safely.htm' },
    { name: 'HSE: electrical safety', url: 'https://www.hse.gov.uk/electricity/introduction.htm' },
    { name: 'HSE: a worker’s guide to asbestos', url: 'https://www.hse.gov.uk/asbestos/workers.htm' },
    { name: 'HSE: if you find or disturb asbestos', url: 'https://www.hse.gov.uk/pubns/guidance/em1.pdf' },
    { name: 'HSE: safe use of cleaning substances', url: 'https://www.hse.gov.uk/pubns/cais22.pdf' },
    { name: 'GOV.UK: fire safety training and drills', url: 'https://www.gov.uk/workplace-fire-safety-your-responsibilities/fire-safety-equipment-drills-and-training' },
    { name: 'Acas: reporting a risk', url: 'https://www.acas.org.uk/health-and-safety-at-work/reporting-a-risk' },
    { name: 'HSE: accidents that have to be reported', url: 'https://www.hse.gov.uk/riddor/types-of-reportable-incidents.htm' },
    { name: 'St John Ambulance: burns and scalds', url: 'https://www.sja.org.uk/first-aid-advice/burns-and-scalds/' },
    { name: 'NHS: treating burns, and electric shocks', url: 'https://www.nhs.uk/conditions/burns-and-scalds/treatment/' },
  ],
  lessons: [
    { title: 'Whose job is it?', body: text(`
      The business is responsible for your safety. You have to help.

      ## What we have to do
      - Work out what could hurt you, and do something about it. That's a **risk assessment**.
      - Explain it in a way you understand.
      - Train you, and give you any safety gear you need. **You never pay for either.**
      - Provide toilets, drinking water, somewhere to wash and first aid.

      ## What you have to do
      - Do the job the way you were shown.
      - Take care of yourself, and of anyone your work could hurt. That includes customers and passers-by.
      - Tell someone if you think anybody is in serious danger.

      ## The main dangers here
      [the main dangers in your work, from your risk assessment]

      The person who looks after health and safety here is [who looks after health and safety]. The law is on a poster at [where the health and safety law poster is, or say everyone has the leaflet].`),
      check: q('You need safety boots for the job. Who pays?', ['You do', 'The business', 'Half each'], 1, 'If you need it to be safe, it’s free to you.') },
    { title: 'If it isn’t safe, stop', body: text(`
      This is the most important lesson here.

      1. **Stop.** No job is worth getting hurt for, however late it's running.
      2. **Keep other people away,** if you can do that safely.
      3. **Tell [who to tell about a danger].** Do it now, not at the end of the day.
      4. **Put it right only if you can do that safely.** Mopping up a spill is fine. Mending a machine probably isn't.

      ## If you're in serious danger right now
      Leave. You don't need anyone's permission, and you don't have to go back until it's safe. The law protects you if you had good reason to think you were in danger. You won't be in trouble here for being careful.

      ## Near misses
      A near miss is when something could have hurt somebody but didn't. Tell us about those too. The next one might not miss.

      ## If nothing gets done
      Say it again, to someone more senior. If that doesn't work, you can tell the Health and Safety Executive yourself, at hse.gov.uk.`),
      check: q('A scaffold you’ve been told to work from feels loose. The customer’s waiting. What do you do?', ['Be quick and careful', 'Stay off it, and tell someone now', 'Finish today, then mention it'], 1, 'A late job can be put right. A fall often can’t.') },
    { title: 'Slips, trips and lifting', body: text(`
      These sound dull. They also cause nearly half of the injuries that employers report.

      ## Slips and trips
      - Wipe up a spill as soon as you see it, or stand by it until someone brings a mop.
      - Keep walkways and stairs clear. A box "just for a minute" is how it happens.
      - Run cables round the edge, not across the floor.
      - Wear shoes that grip.

      ## Before you lift
      Ask whether it needs lifting at all. Could you use a trolley, split the load, or get someone to help? Then plan the way, and move anything you might trip on.

      ## When you lift
      1. Put your feet apart, with one a little in front.
      2. Bend a bit at the back, hips and knees. Don't stoop right over, or squat right down.
      3. Hug the load close to your waist, with the heaviest side against you.
      4. Lift smoothly. Don't snatch.
      5. **Turn by moving your feet. Never twist.**
      6. Put it down first, then slide it into place.

      Being able to lift something isn't the same as being able to lift it safely. If you're not sure, ask for help. If you're pregnant or have a bad back, tell us, and we'll change what you do.`),
      check: q('You’ve picked up a heavy box and need to put it on a shelf to your left. How?', ['Twist at the waist', 'Move your feet round', 'Lean across'], 1, 'Twisting with a load is how backs get hurt.') },
    { title: 'Ladders, tools and vehicles', body: text(`
      Falling from a height kills more people at work than anything else. Being hit by a vehicle comes next.

      ## Ladders
      Only use one if you've been shown how, and only for light, short jobs. If you'd be up it for more than 30 minutes, it's the wrong thing to use.

      - **Look it over first:** feet, rungs and locks. If anything's bent, loose or missing, don't use it.
      - **Stand it on firm, level ground.** Never on a pallet, bricks or a van.
      - **Lean it at 1 in 4:** one out for every four up. Secure it, and never rest it on plastic guttering or glass.
      - **Keep hold:** two feet and one hand.
      - **Don't stretch.** Keep your belt buckle between the sides. Climb down and move it instead.
      - **Stay off the top three rungs or steps.**
      - **Keep 6 metres away from overhead power lines.** Electricity can jump. If you'd be nearer than that, stop and ask.

      ## Tools and machines
      - Don't use one you haven't been shown.
      - Never take a guard off, or tie one back.
      - Switch it off and unplug it before you clean it, clear it or change a blade.
      - Loose sleeves, long hair and jewellery catch. Tie them back or take them off.

      ## Vehicles
      Stay where drivers can see you, and never walk behind one that's reversing. If you drive for work, don't touch your phone, and stop if you're tired.`),
      check: q('You can almost reach the last bit from the ladder. What do you do?', ['Stretch, it’s only a second', 'Climb down and move the ladder', 'Put one foot on the wall'], 1, 'Reaching too far is what tips people off.') },
    { title: 'Fire, electricity and things you can’t see', body: text(`
      ## If you find a fire
      1. Set off the alarm, or shout.
      2. Get out by the nearest way. **Don't stop for your things, and don't use a lift.**
      3. Ring 999 once you're outside.
      4. Go to [the meeting point], so we know you're safe.
      5. Don't go back in for anything.

      Only use a fire extinguisher if you've been trained to, the fire is small, and you can still get out behind you. Never block a fire exit or wedge a fire door open.

      ## Electricity
      - Look at the plug and cable before you use something. If it's cracked, taped up or scorched, don't use it. Label it and tell us.
      - Don't plug one extension lead into another.
      - Don't mend it yourself unless that's your job.
      - Before you drill, assume there are cables in the wall.

      ## Chemicals
      - Read the label, and wear what it says to.
      - **Never mix cleaning products.** Bleach with a toilet cleaner or ammonia gives off a harmful gas.
      - Never put anything in a drinks bottle or an unmarked one.

      ## Asbestos
      It can be in any building built or refurbished before 2000, including homes. You can't see or smell the fibres, and breathing them in can kill you years later. If you find something that might be asbestos, or you've broken into it:

      1. Stop work. Don't sweep up.
      2. Keep everybody out.
      3. If you've got dust on you, get clear of it, then stay put and ring us. Don't walk it through the building or into your van.
      4. Tell [who to tell about a danger] straight away.`),
      check: q('You’re drilling in a 1970s house and hit a grey board you don’t recognise. What now?', ['Carry on, with the window open', 'Sweep up and take a look', 'Stop, keep people out and tell us'], 2, 'If it’s asbestos, every extra minute puts more of it in the air.') },
    { title: 'When someone’s hurt', body: text(`
      1. **Check it's safe for you first.** You can't help if you're hurt too.
      2. **Ring 999** if it's serious: they won't wake up, aren't breathing properly, are bleeding heavily, have chest pain, have had a bad fall, or you're just not sure.
      3. **Fetch our first aider:** [your first aider's name]. The first aid box is at [where the first aid box is].
      4. **Stay with them** until help comes. Don't move them unless they're in danger where they are.

      ## Two to remember
      - **Burns:** put it under cool running water for at least 20 minutes. No ice, no butter and no cream.
      - **Electric shock:** don't touch them. Switch the power off first, then ring 999. If you can't switch it off, ring 999 and keep others away. If it's an overhead or underground cable, stay well back and ring 999.

      ## Afterwards
      Tell us the same day, and write it down in [where accidents are written down]: who, when, where and what happened. Do it even if it seems small. Some accidents have to be reported by law, and there are time limits. If you're still off or can't do your usual work a week later, make sure we know.

      ## It isn't only accidents
      Work can make you ill as well: a sore back, itchy hands, ringing ears, or stress that won't let you sleep. Tell your manager early. It's much easier to put right at the start.

      ## On your own
      If you work alone, make sure someone knows where you are and when you'll be finished. Here, that's [how people working alone check in].`),
      check: q('A colleague is lying on the floor, still holding a drill with a damaged cable. What’s first?', ['Pull them away', 'Switch off the power', 'Pour water on their hand'], 1, 'Touch them while it’s live and there are two people to rescue.') },
  ],
  quiz: [
    q('Who has to help keep people safe here?', ['Only the owner', 'Everyone', 'Only the first aider'], 1, 'The business is responsible, and everyone has to help.'),
    q('You’re told to do something that puts you in serious danger. What can you do?', ['Do it, then complain', 'Ask for more money', 'Refuse, and leave if you need to'], 2, 'The law protects you if you have good reason to think you’re in danger.'),
    q('What’s the best way to move something heavy?', ['With a trolley, or some help', 'Quickly', 'With your back bent right over'], 0, 'The safest lift is the one you don’t have to do.'),
    q('How do you lean a ladder?', ['As upright as it’ll go', 'One out for every four up', 'Against the guttering'], 1, 'Too steep and it tips back. Too flat and the feet slide.'),
    q('The guard on a saw keeps getting in the way. What do you do?', ['Tie it back', 'Take it off for this one job', 'Leave it on, and tell us'], 2, 'There may be a better tool for the job.'),
    q('The fire alarm goes off and your coat’s upstairs. What do you do?', ['Leave it', 'Fetch it, quickly', 'Send someone else'], 0, 'People have died going back for less.'),
    q('What happens if you mix bleach with toilet cleaner?', ['It cleans better', 'It can give off a harmful gas', 'Nothing'], 1, 'One product at a time, always.'),
    q('You burn your hand on a pan. What do you do?', ['Put butter on it', 'Hold ice on it', 'Hold it under cool running water for 20 minutes'], 2, 'It feels like a long time. It makes a real difference.'),
    q('A shelf fell where you’d been standing a minute before. Nobody was hurt. Do you tell anyone?', ['Yes, today', 'No, nobody was hurt', 'Only if it happens again'], 0, 'Next time someone might be there.'),
  ],
};

const biscuit: StarterCourse = {
  id: 'biscuit', title: 'Using Biscuit CRM', summary: 'Finding your way round: customers, quotes, jobs, invoices, and asking for time off.', everyone: false, checked: '2026-12-27', sources: [],
  lessons: [
    { title: 'Finding your way round', body: text(`
      Biscuit CRM is where we keep our customers, work and money. It runs in your web browser, on a computer or a phone.

      Across the top, or the bottom on a phone, are the things used most: **Customers**, **Quotes**, **Invoices**, **Money**, **Tasks** and **More**. Everything else is under More. You might not have all of these, because some people see their department's screens instead.

      ## Two things to know
      - **It works without the internet.** What you do is kept on your device, and goes to everyone else when you're back online. If you've been offline all day, open Biscuit CRM somewhere with a signal before you finish.
      - **It belongs to the device you're on.** Don't clear your browser's data, and don't sign in on someone else's computer without asking.

      ## Try it
      Open Biscuit CRM in another tab, press More, and have a look at what's there. Looking doesn't change anything.`),
      check: q('You’ve been working with no signal all day. What should you do before you finish?', ['Clear the browser', 'Open Biscuit CRM where there’s a signal', 'Write it all out on paper'], 1, 'That’s when your work reaches everyone else.') },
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
      Under Quotes, choose the customer, add a line for each thing, and check the VAT and the total before it goes. A bigger discount may need someone to agree it. Biscuit CRM tells you when it does.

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
      - **A new bank account for a supplier has to be confirmed** by ringing a number we already had. Biscuit CRM holds the payment until it has been.

      If a figure looks wrong, say so before you change anything. [who looks after invoices and money] can help.`),
      check: q('You spot a mistake on an invoice you’ve already issued. How is it put right?', ['Edit it', 'With a credit note', 'Delete it'], 1, 'Issued invoices are part of the accounts, so they aren’t changed.') },
    { title: 'Your own things', body: text(`
      ## Time off
      More, then **Rota, leave, handbook and training**, then **Holiday & leave**. Biscuit CRM works out the days, and shows when it's been agreed.

      ## Tasks
      Things you need to do are under **Tasks**. Tick them off as you go, so nobody chases you for something you've done.

      ## Not sure about a message?
      More, then **Scam check**. Paste it in to see the warning signs. If you're still not sure, ask.

      ## Stuck?
      Ask [who to ask about Biscuit CRM]. If something looks broken, take a picture of the screen before you close it. That's the most useful thing you can send.`),
      check: q('Something in Biscuit CRM looks broken. What helps most?', ['Closing it quickly', 'A picture of the screen', 'Trying it ten more times'], 1, 'Then whoever fixes it can see what you saw.') },
  ],
  quiz: [
    q('Where are the screens you can’t see along the main menu?', ['Under More', 'In your emails', 'They’ve been deleted'], 0, 'More has everything else you can use.'),
    q('What’s the trouble with adding the same customer twice?', ['Nothing', 'Their history is split in two', 'It costs more'], 1, 'Search first, every time.'),
    q('When do you take the “before” photos on a job?', ['Before you touch anything', 'When you’ve finished', 'Only if something breaks'], 0, 'You can’t go back for them.'),
    q('A customer says they paid this morning, but it isn’t in the bank yet. Do you record it?', ['Yes, take their word', 'No, wait until it arrives', 'Record half'], 1, 'Otherwise we’d stop asking for money we haven’t had.'),
    q('Where do you ask for time off?', ['Holiday & leave', 'Quotes', 'Scam check'], 0, 'It works out the days for you.'),
  ],
};

export const STARTER_COURSES: StarterCourse[] = [firstWeek, safety, respect, scams, gdpr, biscuit];

/** These teach UK law and UK phone numbers. */
const UK_COURSES = ['safety', 'respect', 'scams', 'gdpr'];
export const startersHere = (): StarterCourse[] => (inUK() ? STARTER_COURSES : STARTER_COURSES.filter((c) => !UK_COURSES.includes(c.id)));
