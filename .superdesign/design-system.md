# Court time

A person books a tennis or pickleball court without choosing a club. They pick a sport and a Denver day, see each open time once, give a name and phone, and only then learn the club and court.

## Job

Find a time that is actually open, book it in one step, and come back later to see or cancel it.

## Screens

1. Find a court. Sport, Denver date within 90 days, one list of times with duration.
2. Empty day.
3. One club could not be checked. The other club’s times still show, and the failed club is named.
4. Loading. Sport and date stay put. Times are not a blank page.
5. Booking sheet. First name, last name, phone. Optional member id, with the club control labeled as the issuer of that id.
6. Sheet errors. Missing name, invalid US phone, ambiguous member, or the time disappeared before submit.
7. Confirmation. Club name and court name appear here for the first time, with the sport and the Denver time.
8. My bookings. Upcoming and past. Unknown stays visible as needing attention. Cancel asks first. A short activity line may say Northside was taken, so this was booked at Riverside. No HTTP codes.

## Layout

No dashboard, sidebar, charts, or court inventory. One column, max 40rem, centered on desktop with wide paper margins. On a phone the column is the screen, with 20px side padding. A quiet top row holds the wordmark “Court time” and a text link “My bookings”. The page title is the task, not the product name.

## Color

Use only these. Do not add purple, neon, gradients, or a second accent.

- paper: #f4efe6, page background
- ink: #1c1915, titles and times
- clay: #c4622d, the only filled action color. White label.
- clay-pressed: #a35024, pressed and hover
- line: #e4d9c8, hairline rules and input borders
- stone: #6f675e, secondary text
- court: #2f6b4f, confirmed and open. Used as a small status word, never as a large fill.
- alert: #8f3d32, errors and unknown. A sentence, not a banner block of red.
- sheet: #fffaf3, the booking sheet surface

Map clay to the existing primary token. Map paper to background. Map ink to foreground. Map stone to muted-foreground. Map line to border.

## Type

- Geist Sans for everything except the clock.
- Geist Mono for the clock only. Tabular figures. The start time is the largest text on the page, about 2.5rem on the list and 3.25rem on the sheet and confirmation. Weight 500. Tracking tight. No serif, no display face.
- Titles in Geist Sans, 1.75rem, weight 560, tracking -0.03em.
- Labels 0.75rem, uppercase, tracking 0.08em, stone.
- Body 1rem, ink, line-height 1.45.

## Shape and elevation

Radius 10px on buttons, inputs, and time rows. The sheet uses 16px on the top corners when it is a bottom sheet, and 16px all around when it is a centered desktop dialog. Shadows: none on the page. The sheet gets one soft shadow, 0 24px 60px rgba(28, 25, 21, 0.16). No cards around each time. Rows are separated by a 1px line.

## Components

- Sport control: two equal text buttons in one outlined group. Selected is ink fill with paper text. Unselected is paper with ink text. Tennis and Pickleball. No icons.
- Date: a horizontal strip of seven days. Selected day is ink. Other days are stone. Chevrons move the strip. The selected date is also written in full under the strip: “Tuesday, December 15”.
- Time row: mono start time, sans duration (“60 min”), and a clay “Book” button aligned to the right. The whole row is one hit target on a phone. Hover warms the row to #efe7da. Do not show a club or a court.
- Primary button: clay fill, paper text, height 48px, full width inside the sheet. Label is a verb with the time when it fits: “Book 10:00 AM”.
- Secondary button: transparent, ink text, 1px line border.
- Inputs: 48px, paper fill, line border, ink text. Focus ring is a 3px clay at 35% opacity, matching the existing button focus treatment.
- Status words: Confirmed in court green. Cancelled in stone. Unknown in alert, followed by “Needs attention”.

## Motion

150ms ease-out. The sheet rises 16px and fades in. Time rows do not bounce. Loading rows are quiet pulses in the line color, three of them, the height of a time row.

## Copy voice

Short, specific, calm. Name the clubs only when the person needs them: a partial failure, the optional member id, confirmation, and history. Club names are “Northside Racquet Club” and “Riverside Sports Center”. Court example: “Tennis Court 1”. Times are Denver, written as “10:00 AM”, durations as “60 min” or “45 min”.

## Sample day

Tuesday, December 15. Tennis selected. Times, each once: 7:00 AM 60 min, 10:00 AM 60 min, 1:00 PM 60 min, 4:30 PM 60 min. Pickleball durations are 45 min.

## Do not

Do not show both clubs on a time row. Do not ask the person to pick a court. Do not use a calendar grid, a sidebar, avatar, rating, map, or stock photography. Do not invent a logo mark, initials badge, or icon wordmark. The wordmark is the words “Court time” in Geist Sans.
