# Slotwell

Online appointment booking for small businesses. Customers pick a service, a person and a free time. The owner sees everything in one calendar.

![The booking page](docs/book.png)
![The owner's calendar](docs/week.png)

<img src="docs/phone.png" width="280" alt="Booking on a phone"> <img src="docs/ticket.png" width="280" alt="The finished booking">

The business and the people in the pictures are invented.

## What it does

**For customers**

- Free times shown like a station timetable, for one person or for whoever is free
- No account. A private link lets them see, move or cancel the appointment, and add it to their calendar
- Confirmation, changes and a reminder by email

**For the owner**

- Day and week calendar. Drag an appointment to another time or person, click an empty time to add one
- New bookings appear at once, without reloading
- Working hours with breaks, holidays and sick days, quiet time after an appointment
- Customers with their history, missed visits and private notes, and a way to delete them
- Rules: how early, how late and how far ahead people can book

## Download for Windows

1. Download [Slotwell-Windows.zip](https://github.com/damsarachethiyaa-dev/slotwell/releases/latest/download/Slotwell-Windows.zip) and unpack it.
2. Double-click **Start Slotwell**, or **Try the sample shop** to look around in an invented barber shop.

Nothing has to be installed. Windows may warn about a file from the internet: **More info → Run anyway**.

## Run it from the code

Needs [Node.js 26](https://nodejs.org).

```
git clone https://github.com/damsarachethiyaa-dev/slotwell.git
cd slotwell
npm install
npm run build
npm run sample
```

This opens an invented barber shop on http://localhost:4601. The calendar is at `/owner`, the password is `sample-password`.

For your own business, run `npm start` and open the setup link it prints. With Docker: `docker compose up -d --build`, then `docker compose logs` shows the link.

## Nobody is booked twice

Two people can press "Book" for the same time in the same moment. Checking first and saving afterwards is not enough, because both checks can pass before either is saved.

Slotwell takes the write lock before it checks. On top of that, a trigger in the database refuses every appointment that overlaps another one of the same person, whatever the code above it does. One test lets 60 customers ask two separate servers for the same time at once. With two people working, exactly two get it.

Other details worth knowing:

- **Clock changes.** Working hours are kept as wall clock times and turned into moments day by day with `Temporal`. The hour that does not exist in spring is never offered.
- **Time zones.** Everybody sees the clock of the business, also when they book from another country.
- **Emails** are stored together with the booking, in one step, and sent afterwards. If the mail server is down, they wait and are tried again.

## Settings

| Variable | Meaning |
| --- | --- |
| `PORT`, `HOST` | Where it listens. Default `4600` on `127.0.0.1` |
| `PUBLIC_URL` | The address customers use, for the links in emails |
| `SMTP_URL` | Your mail server, like `smtps://user:password@smtp.example.com`. Without it no emails are sent |
| `MAIL_FROM` | The sender's address |
| `TRUST_PROXY` | Set to `1` behind a reverse proxy, so limits count visitors and not the proxy |
| `DATABASE` | The database file. Default `data/slotwell.db` |

On the internet, put it behind a reverse proxy with https.

## How it is made

| Part | What it is |
| --- | --- |
| `server` | TypeScript on Node, with SQLite. `slots.ts` finds free times, `book.ts` books, `db.ts` holds the overlap rule |
| `web` | The pages, in React |
| `tests` | `npm test` for the server, `npm run test:ui` clicks through the pages in Chrome |

## Limits

- One business per installation, and one login for the owner. Staff have no logins of their own.
- No online payment. Prices are shown, and paid in the shop.
- No text messages.

## Licence

[MIT](LICENSE). Made by Chethiya Rathnasekara. The typeface is [Figtree](https://github.com/erikdkennedy/figtree) (SIL Open Font License).
