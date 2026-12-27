export interface BibleVerse {
  id: string;
  reference: string;
  text: string;
}

export const DEFENSE_VERSES: BibleVerse[] = [
  {
    id: 'psalm_23_4',
    reference: 'Psalm 23:4',
    text: 'Even though I walk through the darkest valley I will fear no evil',
  },
  {
    id: 'psalm_91_5',
    reference: 'Psalm 91:5',
    text: 'You will not fear the terror of night nor the arrow that flies by day',
  },
  {
    id: 'isaiah_41_10',
    reference: 'Isaiah 41:10',
    text: 'Do not fear for I am with you do not be dismayed for I am your God',
  },
  {
    id: '2_tim_1_7',
    reference: '2 Timothy 1:7',
    text: 'God gave us a spirit not of fear but of power and love and self control',
  },
  {
    id: 'james_4_7',
    reference: 'James 4:7',
    text: 'Submit yourselves therefore to God resist the devil and he will flee from you',
  },
  {
    id: 'psalm_27_1',
    reference: 'Psalm 27:1',
    text: 'The Lord is my light and my salvation whom shall I fear',
  },
];

export const ESCAPE_SEAL_VERSE: BibleVerse = {
  id: 'john_1_5',
  reference: 'John 1:5',
  text: 'The light shines in the darkness and the darkness has not overcome it',
};

export function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, '');
}
