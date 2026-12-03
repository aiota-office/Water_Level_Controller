// The text of the policy pages (/privacy, /terms, /cookies). Plain language, written to match what the app really does.
// Please have a lawyer read these before real customers rely on them, and update UPDATED when anything changes.
export const UPDATED = "2 December 2026";

export const POLICIES = {
  privacy: {
    title: "Privacy Policy",
    intro: "JALOTA keeps your water tanks and pump under control. To do that we handle some personal information. This page says what, why, and who can see it, in plain words.",
    sections: [
      { h: "Who we are", p: ["JALOTA is a smart water level control service: sensors in your tanks, a controller at your pump, and this web app. \"We\" means the JALOTA team that runs it. You can reach us from the Contact part of the home page."] },
      { h: "What we collect", ul: [
        "Your account: name, email, phone number and address, an optional photo, and your password (kept only as a one-way scrambled form, so nobody can read it).",
        "Your system: tank levels, when the motor turned on and off and why, faults and events from the controller, alerts, schedules, settings such as tank size, motor power and electricity rate, device IDs, firmware versions, signal strength, the name of the Wi-Fi network the controller uses (never its password), and the position of your site if one was entered.",
        "Help and questions: requests you raise and the replies, and questions sent from the form on the home page (your name, phone or email, and message).",
        "Technical details: the internet address and time of each login and of each change made in the app (the audit log), and basic browser details that every website receives.",
      ] },
      { h: "How we use it", ul: [
        "To run your system, show you its live state and history, and let you control the motor.",
        "To send alerts and the summary email you asked for, and to answer your requests and questions.",
        "To keep the service safe and reliable: limits on wrong passwords, the audit log, backups and fixing faults.",
        "To count things in general, such as how many homes use JALOTA. Those numbers do not name anyone.",
      ], p2: "We do not sell your information and we do not use it for advertising." },
      { h: "Who can see it", ul: [
        "You, and the family logins you add (you choose view-only or full control).",
        "The technician who installed and looks after your site, and support staff while they handle your request.",
        "The people who run the service (administrators and developers). When an administrator looks at your account to help you, it is read-only and recorded in the audit log.",
        "Companies that deliver our messages: the email provider, the SMS provider and WhatsApp when switched on. They receive your phone number or email and the text of the alert, only to deliver it.",
        "When the AI helper is switched on and you ask it a question, your question and a summary of that site's records (levels, motor and alert history, settings, usage; no names, emails or phone numbers) are sent to Anthropic, the company behind the Claude AI model, only to write the answer.",
        "Authorities, only when the law requires it.",
      ] },
      { h: "How long we keep it", p: ["We keep your account and your system's history while your account exists, so you can see your usage over time. The audit log is kept for about 13 months. When an account is deleted we remove its personal details; we may keep records that the law requires or that no longer identify you."] },
      { h: "How we protect it", ul: [
        "Passwords are stored scrambled, logins expire, and repeated wrong passwords lock the login for a while.",
        "The hosted app uses an encrypted connection (HTTPS). Administrators can switch on two-step login with an authenticator app.",
        "Each login only sees what its role needs, and every change made by staff is written to the audit log.",
        "No system is perfectly safe. If something goes wrong with your information we will tell you.",
      ] },
      { h: "Your choices", ul: [
        "Ask to see, correct or delete your information by contacting us.",
        "Turn the summary email on or off in your profile, change your language, and remove family logins any time.",
        "Alerts are there for your safety, so they stay on. Ask your technician if you want a channel changed.",
      ] },
      { h: "Children", p: ["JALOTA is meant for adults who own or look after a building. It is not aimed at children."] },
      { h: "Changes to this page", p: ["When we change this policy we update the date at the top, and tell you in the app if the change matters."] },
    ],
  },

  terms: {
    title: "Terms of Use",
    intro: "These are the rules for using the JALOTA web app and its alerts. By logging in you agree to them.",
    sections: [
      { h: "Your account", ul: [
        "Accounts are made for you by your technician or by us. Keep your password to yourself; you are responsible for what is done with your login.",
        "Family logins you add can look at your system, and control the motor too if you allow it. You are responsible for who you add.",
        "Tell us at once if you think someone else is using your login.",
      ] },
      { h: "What the service does", p: ["JALOTA shows your tank levels, lets you switch the motor on and off, runs schedules, and sends alerts. Water saved, electricity, forecasts and the pump health score are estimates worked out from the readings. They are a guide, not a measurement."] },
      { h: "Safety comes first", ul: [
        "The controller's safety rules (stop when the tank is full, never run a dry pump, a longest run time, wait between starts) run on the controller itself. They keep working when Wi-Fi, power to the router or this web app is down.",
        "Do not rely on the app, an alert or a forecast alone to prevent overflow or a dry pump. Keep your overflow pipe, float valve and tank fittings in good order.",
        "Have the installation and the motor wiring done by a qualified technician. Never open the controller or touch the wiring while it is powered.",
      ] },
      { h: "Alerts and messages", p: ["We send alerts by email, SMS and WhatsApp as best we can. Delivery depends on your phone network, internet, power and the message companies, so a message can arrive late or not at all. The app's own alert list is the reliable record."] },
      { h: "Using JALOTA fairly", ul: [
        "Do not try to get into other people's accounts or systems, overload the service, or take it apart to find weaknesses.",
        "Do not use it for anything unlawful.",
        "We may stop an account that is used in ways that harm the service or other people.",
      ] },
      { h: "Updates and availability", p: ["We update the app, and the controller's firmware can be updated over Wi-Fi (it goes back to the old version by itself if the new one cannot reach the app). We aim to keep the service running but cannot promise it will never be down; we may announce planned maintenance in the app."] },
      { h: "Hardware and warranty", p: ["The sensors and controller are covered by the terms of your purchase and installation with your technician or dealer. Nothing here takes away rights the law gives you."] },
      { h: "Our responsibility", p: ["To the extent the law allows, we are not responsible for indirect losses, such as water or electricity wasted or damage caused when power, Wi-Fi, a sensor, the pump or the pipes fail. Nothing here limits responsibility that cannot be limited by law."] },
      { h: "Ending", p: ["You can stop using JALOTA any time and ask us to delete your account. We can end or suspend access for misuse."] },
      { h: "Law", p: ["These terms follow the laws of India."] },
      { h: "Questions", p: ["Use the form or the contact details at the bottom of the home page."] },
    ],
  },

  cookies: {
    title: "Cookies and local storage",
    intro: "JALOTA does not use cookies, advertising trackers or analytics. It does keep a few small things in your browser so the app works.",
    sections: [
      { h: "What is kept in your browser", ul: [
        "Your login (so you stay logged in on your phone or computer until you log out).",
        "Your choices: language, light or dark theme, which controller you were looking at, and which announcements you hid.",
        "A note that you have seen the first-time help tour.",
        "Saved app files, so JALOTA opens fast and can be added to your home screen like an app.",
      ] },
      { h: "Other websites we load from", p: ["The maps in the staff and admin pages load map pictures from OpenStreetMap, which can see your internet address when they do. Nothing else on the site is loaded from other companies."] },
      { h: "Clearing it", ul: [
        "Logging out removes your login from the browser.",
        "To remove everything, clear this site's data in your browser's settings. You will have to log in again.",
      ] },
    ],
  },
};
