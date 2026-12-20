/** Где была прокрутка очереди, когда оператор открыл карточку: «назад» вернёт её. */
const STORAGE_KEY = 'operator-queue-scroll';

interface SavedScroll {
  search: string;
  y: number;
}

/** Запомнить прокрутку очереди с этими параметрами адреса перед переходом в карточку. */
export function rememberQueueScroll(search: string): void {
  const saved: SavedScroll = { search, y: window.scrollY };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

/** Прокрутка, запомненная для очереди с этими параметрами; читается один раз. */
export function takeQueueScroll(search: string): number | null {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  if (raw === null) return null;
  try {
    const saved = JSON.parse(raw) as Partial<SavedScroll>;
    return saved.search === search && typeof saved.y === 'number' ? saved.y : null;
  } catch {
    return null;
  }
}
