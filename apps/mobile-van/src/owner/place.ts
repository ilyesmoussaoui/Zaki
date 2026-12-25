export const OWNER_PATH = '/proprietaire';

const KEY = 'zaki.owner';
/** Whether the owner signed in here last, so the icon on the home screen opens their board. */
export const isOwnerPhone = (): boolean => localStorage.getItem(KEY) !== null;
export const rememberOwner = (is: boolean): void => {
  if (is) localStorage.setItem(KEY, '1');
  else localStorage.removeItem(KEY);
};
