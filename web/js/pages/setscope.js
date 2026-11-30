// Settings: one line under each section's title saying who sees the setting or who it affects.
import { html, icon } from '../util.js';

export const SCOPE = {
  company: 'Printed on payslips, certificates and what clients receive',
  formats: 'Everyone in the company sees these formats',
  billing: 'Only you, the owner, see this',
  account: 'Only you, the owner, see this',
  storage: 'Applies to every screenshot in the company',
  hours: 'The company default. A person can have their own on People',
  timeoff: 'Shown to everyone when they ask for time off',
  timesheets: 'Everyone who tracks time sees their own week’s status',
  tasks: 'Shown on every task',
  shots: 'Everyone sees this policy in the desktop app',
  privacy: 'Switching one off asks everyone to agree again',
  open: 'Changes here are shown to everyone they affect',
  live: 'Shown on Team activity',
  integrations: 'Each person makes their own private link on their Profile',
  reports: 'Sent from a mailbox you choose',
  chat: 'GIFs come through Staffwarden, so nobody’s browser talks to GIPHY or Tenor directly',
};
export const scopeLine = (key) => (SCOPE[key] ? html`<span class="sx-scope">${icon('eye')}${SCOPE[key]}</span>` : '');
