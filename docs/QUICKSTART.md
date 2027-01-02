# How to use AML-Filter, page by page

This page shows you how to check a name, read the answer, save your customers, and record what
you decided about each match. You do all of it at [aml-filter.com](https://aml-filter.com), so
there is nothing to install. To run the app from its code, read
[Getting started for developers](GETTING_STARTED.md) instead.

AML-Filter is not legal advice and not a compliance product. A match means "look closer". "No
match" doesn't prove that somebody is on no list. The full disclaimer is in
[NOTICE](../NOTICE).

## Check a name

Open [aml-filter.com/screen](https://aml-filter.com/screen). On the first visit your browser
downloads the lists and a program that compares names, so use Wi-Fi on a phone. Later visits
usually open in seconds.

1. Type a name. The results appear while you type.
2. Fill in the date of birth if you know it. If the list has the same date, that entry moves up.
3. The lines above the search box say which lists are searched, and how old each one is.

On a computer the app searches all four lists. A phone or tablet starts with the US list, to save
memory. Tap **Search all 4 lists** to add the others; each search then takes a few seconds. Once
such a search has worked, this device keeps using all four lists, for your customers too.

![The search page after looking up Vladimir Putin. Above the search box it says which lists are searched and how old they are. He comes up first, and "Why this score?" is open.](assets/screen-putin.png)

### What the answer means

| The page says | What it means |
| --- | --- |
| "25 possible matches" | These names come close, the closest first. Look at each one. Many are other people with a similar name. |
| "No match for … on the US, EU, UN and UK lists." | Nothing close was found. Try another spelling before you move on. |
| "No close match for …" | Some names are a little alike. Choose **Lenient** to see them. |
| "Not a full check" | Some lists were not searched. The box names them, and a button adds them. |
| "Not up to date" | A list is older than it should be. People put on it since then are not in our copy. |
| "Nothing was checked" | No list was searched, so this is not an answer. |
| "The search failed, so this name was NOT cleared." | Something went wrong. Change the name a little to try again. |

No search finds every spelling. Try a name with and without the middle name, in another
spelling, and in its own alphabet.

### Look at one match

A card shows what the list says about somebody: the name, other names, date of birth, country,
address and ID numbers. Compare that with what you know about your customer.

- **Why this score?** shows what was alike, such as the spelling, another name on the list, or
  the date of birth. The score goes from 0% to 100%. The higher it is, the closer the match.
- **Score unaltered** means that nobody changed the score after the app gave it. It says nothing
  about the person. Your browser signs every score and checks that signature when it shows the
  card. If something was changed, the card says "Score altered — don't rely on it". The details are
  under **Score proof**.

### Choose how strict the search is

Start with **Balanced**. **Lenient** shows more names, also ones that are less alike. **Strict**
shows only very close ones, so it can hide somebody who is on a list.

## Save your customers

Open **Customers**. The first time, the app asks for your name and saves it with each decision,
so you can see later who decided what.

**Add one customer.** Type a reference, such as your own customer number, and a name. Add the
country and the date of birth if you have them. Click **Save customer**, and the customer is
checked right away.

**Import a spreadsheet.** Click **Import CSV/XLS/XLSX**. Your file needs a column called
`reference` and one called `name`. It can also have `country`, as two letters such as `DE`, and
`date_of_birth`. Write dates as `1971-03-14`, so that the day and the month can't be mixed up.
Before anything is saved you see how many rows are ready, how many you already have, and which
rows have a mistake. A file can hold up to 5,000 customers and 10 MB.

The **Last check** column says how the last check went:

| It says | What it means |
| --- | --- |
| "2 to review" | Two possible matches wait for you on the **Review** page. |
| "No matches" | This check found nothing. That is no proof: read the next paragraph. |
| "Confirmed match" or "Cleared after review" | You have decided. |
| "US list only", "Old lists", "Not checked" or "Check again" | This was not a full check. The box above the table says what is missing and how to put it right. |

This page can miss names the search finds, so look up each name under **Search** too.

When a list changes, your customers are checked again the next time you open this page. While it
stays open, it looks for new lists every 30 minutes. **Check for updates** does it right away. On
a phone, a tablet or a computer with little memory, your customers are checked against the US list
only, until you tap **Search all 4 lists**.

## Decide about each match

Open **Review**. The strongest matches come first.

![The table on the Review page with three matches for a customer called Vladimir Putin, from the UK, US and EU lists. Each one waits for a decision.](assets/review-putin.png)

1. Compare the person on the list with your customer.
2. Choose **Confirmed match**, **Not a match** or **Closed**, and write down why under **Notes**.
3. Click **Save decision**.

You decide about a match once. It comes back only if your customer's details or the entry on the
list change, and then it says "CHANGED — needs re-review". **History** shows when a match was
found, who decided what, and when.

**Write SAR** helps you write a suspicious activity report. The app fills in the customer, the
match and the lists of the last check. Where it happened and why it is suspicious is for you to
write. It doesn't send the report: even after **Save final report** it is only saved in your
browser, and nobody gets it. If you have to file one, do it yourself through the official system.

## Change what is checked

**Settings** changes how your customers are checked. The search page has its own buttons. Click
**Apply** when you are done, and your customers are checked again.

- **Strictness** sets how close a name must be before a customer gets a match. You can set it for
  one list only under **Strictness for one list**.
- **Sanctions lists** turns a list on or off. While a list is off, no customer shows as clear.
- **Clear cached lists** deletes the downloaded lists. The next visit downloads them again. Your
  customers and decisions stay.

## Keep your records safe

Your customers, decisions and notes are saved in this browser, on this device, and nowhere else.
If you clear the browser's data for aml-filter.com, they are gone, and nobody can get them back.

- **Export XLSX** saves your customers, the result of each one's last check, and the lists it
  covered. Your decisions, notes and history are not in the file, so it isn't a full backup.
- To move your customers to another computer, export them, open the app there, and import the
  file. They are checked again.
- Deleting a customer also deletes their matches, your decisions and the history. A suspicious
  activity report that you wrote about them stays.
- Each browser signs its score proofs with its own key. If you want to check old proofs on a new
  computer, export the key under **Settings** first. You choose a passphrase of at least 12
  characters, and nobody can recover it for you.

## If something goes wrong

- **"The sanctions lists did not download".** Check your connection and click **Retry**. You need to
  be online to open the app.
- **"We couldn't confirm the sanctions lists are genuine".** The copy on your device was damaged or changed, and the
  app won't search it. Click **Clear cached lists** and load them again.
- **"Could not open your saved customers".** Only one tab can open your customers at a time. Close other
  AML-Filter tabs and reload the page.
- **"This browser can't run AML-Filter".** Use a current Chrome, Edge or Firefox, or
  Safari 17 or later.

How all of this works inside is in [Architecture](ARCHITECTURE.md).
