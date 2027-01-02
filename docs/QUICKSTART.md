# How to use AML-Filter, page by page

This page shows you how to check a name, read the answer, save your customers, and record what
you decided about each match. You do all of it at [aml-filter.com](https://aml-filter.com), so
there is nothing to install. To run the app from its code, read
[Getting started for developers](GETTING_STARTED.md) instead.

AML-Filter is not legal advice and not a compliance product. A match means "look closer". "No
match" doesn't prove that somebody is not on a list. The full disclaimer is in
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

![The Screen page after a search for Vladimir Putin. Above the search box it says which lists are searched and how old they are. He comes up first, and "Why this score?" is open.](assets/screen-putin.png)

### What the answer means

| The page says | What it means |
| --- | --- |
| "25 potential matches" | If you typed two words or more, listed names with all of them come first, then the closest ones. Look at each one. Many are other people with a similar name. The page shows 25 at most. Add a surname or a middle name to see others. |
| "No match for … on the US, EU, UN and UK lists." | Nothing close was found. Try another spelling before you move on. |
| "No close match for …" | Some names are a little alike. Choose **Lenient** to see them. |
| "Not a full check" | Some lists were not searched. The box names them, and a button adds them. |
| "Not up to date" | A list is older than it should be. People put on it since then are not in our copy. |
| "Nothing was checked" | No list was searched, so this is not an answer. |
| "Screening failed — this name was NOT cleared." | Something went wrong. Change the name a little to try again. |

No search finds every spelling. Try a name with and without the middle name, in another
spelling, and in its own alphabet.

### Look at one match

A card shows the name, other names, one date of birth and the country. The official list often has
more: addresses, ID numbers, other dates of birth. Look the person up there before you decide.
[NOTICE](../NOTICE) has the address of each list.

- **Why this score?** shows what was alike, such as the spelling, another name on the list, or
  the date of birth. The score goes from 0 to 1. The higher it is, the closer the match.
- **Score unaltered** means that the score on your screen is the one the app worked out. It says
  nothing about the person. If something changed the score, the card says "Score altered — don't
  rely on it". The details are under **Score proof**.

### Choose how strict the search is

Start with **Balanced**. **Lenient** shows more names, also ones that are less alike. **Strict**
shows fewer names. It can hide somebody who is on a list, and it still shows some that share only
one word with yours.

## Save your customers

Open **Customers**. The first time, the app asks for your name and saves it with each decision,
so you can see later who decided what.

**Add one customer.** Type a reference, such as your own customer number, and a name. Add the
country and the date of birth if you have them. Click **Onboard**, and the customer is checked
right away.

**Import a spreadsheet.** Click **Import CSV/XLS/XLSX**. Your file needs a column called
`reference` and one called `name`. It can also have `country`, as two letters such as `DE`, and
`date_of_birth`. Write dates as `1971-03-14`, so that the day and the month can't be mixed up.
A file can hold up to 5,000 customers and 10 MB.

Before anything is saved you see the first five customers. Check that the names, numbers and dates
are right. If some letters may be wrong, or if a date such as `04/03/1980` can be read two ways, the
page asks you. A customer you already have is skipped.

Some rows may be left out, for example because a name is missing or the reference belongs to
somebody else. The page lists them with the reason, and **those customers are not checked.** Save
the rows as a file, correct them, and import that file. The list is gone when you close the page.

The **Screening** column says how the last check went:

| It says | What it means |
| --- | --- |
| "2 to review" | Two possible matches wait for you on the **Review** page. |
| "20 to review, then 38 more" | You see 20 at a time. Decide about these, and this page offers to check again. Then you see the next ones. |
| "No matches" | This check found nothing. That is no proof: read the next paragraph. |
| "Confirmed match" or "Cleared after review" | You have decided. |
| "US list only", "Old lists", "Not checked" or "Check again" | This was not a full check. The row says what is missing. |

If your customer's name has two words or more, you always get a match for a listed name with all of
them. Other names have to be closer than in the search, so this page can miss names the search
finds. Search for each name on the **Screen** page too.

When a list changes, your customers are checked again the next time you open this page or
**Review**. While this page stays open, it looks for new lists every 30 minutes. **Check for
updates** does it right away. On a phone, a tablet or a computer with little memory, your customers
are checked against the US list only, until you tap **Search all 4 lists**.

## Decide about each match

Open **Review**. Listed names with every word of your customer's name come first, then the closest
ones.

![The table on the Review page with three matches for a customer called Vladimir Putin, from the UK, US and EU lists. Each one waits for a decision.](assets/review-putin.png)

1. Compare the person on the list with your customer.
2. Choose **Confirmed match**, **Not a match** or **Closed**, and write down why under **Notes**.
3. Click **Resolve**.

You decide about a match once. It comes back only if your customer's details or the entry on the
list change, and then it says "CHANGED — needs re-review". **History** shows when a match was
found, who decided what, and when.

**File SAR** is there for strong matches and for those you confirmed. It helps you write a
suspicious activity report. It asks for your business, the person responsible and an email address,
and fills them in for you on the next report. It doesn't file it: even after **Submit SAR** the report is only saved
in your browser, and nobody gets it. If you have to file one, do it yourself through the official
system.

## Change what is checked

**Settings** changes how your customers are checked. The search page has its own buttons. Click
**Apply** when you are done, and your customers are checked again.

- **Screening sensitivity** sets how close a name must be before a customer gets a match. Under
  **Per-list overrides** you can choose a different setting for each list.
- **Watchlists** turns a list on or off. While a list is off, no customer shows as clear.
- **Clear cached lists** deletes the downloaded lists. The next visit downloads them again. Your
  customers and decisions stay.

## Keep your records safe

Your customers, decisions and notes are saved in this browser, on this device, and nowhere else.
If you clear the browser's data for aml-filter.com, they are gone, and nobody can get them back.

- **Export XLSX** saves a file with one row for each customer: the result of the last check, such as
  "No matches" or "Confirmed match", the day, and the lists that were searched. If your bank asks
  what you checked, this is the file to show. Only the bank can say if it is enough.
- The file isn't a full backup. Who decided about a match, the notes and the history are not in it.
- To move your customers to another computer, export them, open the app there, and import the
  file. They are checked again. Their status and risk rating don't come along, and neither do your
  decisions.
- Deleting a customer also deletes their matches, your decisions and the history. A suspicious
  activity report that you wrote about them stays.

## If something goes wrong

- **"Screening list could not be loaded".** Check your connection and click **Retry**. You need to
  be online to open the app.
- **"Screening list verification failed".** A list was damaged or changed, and the app won't search
  it. Click **Clear cached lists** and load them again. But if the app warns that somebody may be
  tampering with the lists, don't clear them. Try again later.
- **"Local workspace unavailable".** Only one tab can open your customers at a time. Close other
  AML-Filter tabs and reload the page.
- **"This device or browser can't run the local engine".** Use a current Chrome, Edge or Firefox, or
  Safari 17 or later.

To see how it works inside, read [Architecture](ARCHITECTURE.md).
