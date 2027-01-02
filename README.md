# AML-Filter

A free web app that checks a customer's name against the US, EU, UN and UK sanctions lists, in your own browser.

**[Open the app](https://aml-filter.com/screen)** · **[Watch the walkthrough](https://open-source.gainratio.com/aml-filter/)**

Governments keep lists of people and companies you may not be allowed to do business with. A
new customer wants to order, and your bank asks if you checked. You could search four
government websites by hand, or pay a screening company and send it the name.

AML-Filter searches all four lists for you. It shows the close matches and why each one came
up. The names you type stay on your device.

![A search for Vladimir Putin. He comes up first, with the list he is on, his date of birth and why he matched.](docs/assets/search.png)

## Try it

Open [aml-filter.com/screen](https://aml-filter.com/screen). You need no account. The first
visit downloads about 80 MB on a computer and 57 MB on a phone.

1. Type `Vladimir Putin`. He comes up first, then people with similar names.
   A phone or tablet starts with the US list, until you tap **Search all 4 lists**.
2. Open **Customers** to save your own, or import a spreadsheet. Close matches wait on the
   **Review** page.

To run the code, you need [Node 22.13](frontend/.nvmrc):

```bash
git clone https://github.com/gainratio/aml-filter
cd aml-filter/frontend
npm install -g pnpm
pnpm install
pnpm --filter aml-filter-app dev
```

Open http://localhost:5173/screen and type `Vanya Fakovitch`. You should see Ivan Fakovich,
from a made-up list.

## What it finds

It finds names that are spelled nearly the same or sound alike, in any word order. It also
checks the other names a person is listed under. No search finds every spelling, so try a name
in more than one way, and read all the results.

If you type two words or more, listed names with all of them come first. The Customers page
always alerts on those, but it can miss names the search finds. Search for each name too.

We rebuild the lists from the official ones every day. If that fails, the app keeps the last
copy and says how old it is. If a list was tampered with, you get an error, not "no match".

## What it keeps for you

Your customers, decisions and notes are saved only in this browser, so clearing its data
deletes them. You can export your customers, but not your decisions.

If a list changes, your customers are checked again the next time you open **Customers** or
**Review**. A phone, a tablet or a computer with little memory checks them on the US list only,
until you tap **Search all 4 lists**.

## When to use it

Use it if you check your customers yourself. If you need somebody who guarantees the result, pay
a screening company. If several people share the customers, use a program that keeps them in one
place. For one or two names, the official search pages also work, such as
[OFAC's](https://sanctionssearch.ofac.treas.gov/) for the US list.

## What it does not do

- **It is not legal advice and not a compliance product.** Someone qualified has to compare
  each match with the official list and decide. Don't rely on it to meet a legal obligation.
- **It can't clear anyone.** "No match" means that this search found nothing close.
- It doesn't cover politicians (PEPs), news reports, who owns a company, OFAC's other lists,
  or other countries' lists. It also leaves out ships and people that are only banned from
  entering the UK.
- There is no offline mode. It needs a current Chrome, Edge or Firefox, or Safari 17 or later.

## Learn more

- [Every page explained](docs/QUICKSTART.md)
- [How it works](docs/ARCHITECTURE.md), [how the lists are protected](docs/WATCHLIST_FORMAT.md)
- [How often it finds the right name](docs/RECALL.md)
- [Working on the code](docs/GETTING_STARTED.md), [hosting your own copy](docs/DEPLOY.md)
- [Reporting a security problem](SECURITY.md)
- [What changed](CHANGELOG.md)

Free under the [MIT license](LICENSE). The [notice](NOTICE) has the full disclaimer and says
where the lists come from.
