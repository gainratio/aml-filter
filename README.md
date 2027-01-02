# AML-Filter

A free web app that checks a customer's name against the US, EU, UN and UK sanctions lists, in your own browser.

**[Open the app](https://aml-filter.com/screen)** · **[Watch the walkthrough](https://open-source.gainratio.com/aml-filter/)**

Governments keep lists of people and companies you may not be allowed to do business with. A
new customer wants to order, and your bank asks if you checked those lists. You could search
four government websites by hand, or pay a screening company and send it your customers'
names.

AML-Filter searches all four lists for you. It shows the close matches and why each one came
up. You decide if it's the same person. The names you type stay on your device.

![A search for Vladimir Putin. He comes up first, with the list he is on, his date of birth and why he matched.](docs/assets/search.png)

## Try it

Open [aml-filter.com/screen](https://aml-filter.com/screen). There is no account and nothing
to install. The first visit is a large download, so use Wi-Fi on a phone.

1. Type `Vladimir Putin`. He comes up first, and below him people with similar names.
   A phone or tablet starts with the US list; tap **Search all 4 lists** to add the others.
2. **Why this score?** tells you why a result came up.
3. To check your own customers, open **Customers** and add one, or import a spreadsheet.
   Close matches wait on the **Review** page.

To run the code, you need [Node 22.13](frontend/.nvmrc):

```bash
git clone https://github.com/gainratio/aml-filter
cd aml-filter/frontend
npm install -g pnpm
pnpm install
pnpm --filter aml-filter-app dev
```

Open http://localhost:5173/screen and type `Vanya Fakovitch`. You should see Ivan Fakovich,
from a short made-up list. For today's real lists, use `dev:live` instead of `dev`.

## What it finds

It looks for names that are spelled nearly the same or sound alike, in any word order, and for
the other names on each list. `Vladimir Poutine` finds Putin too. No search finds every
spelling, so try a name in more than one way.

We rebuild the lists from the official ones every day.

## What it keeps for you

Your customers, decisions and notes are saved in this one browser and nowhere else, so
clearing its data deletes them. You can export your customers, but not your decisions.

If a list changes, your customers are checked again the next time you open the Customers page.
That page can miss names the search finds, so search for each name too. On a phone, a tablet or
a computer with little memory, it checks the US list only, until you tap **Search all 4 lists**.

## When to use it

Use it if you check your customers yourself.

For certified coverage, or somebody who is accountable, use a screening company. For a whole
team working on the same cases, use software on a shared server. For one or two names, the
official search pages also work, such as [OFAC's](https://sanctionssearch.ofac.treas.gov/).

## What it does not do

- **It is not legal advice and not a compliance product.** Someone qualified has to compare
  each match with the official list and decide. Don't rely on it to meet a legal obligation.
- **It can't clear anyone.** "No match" means that this search found nothing close.
- It doesn't cover politicians (PEPs), news reports, who owns a company, OFAC's other lists,
  or other countries' lists. It also leaves out ships that the UK only bans from its ports,
  and people it only bans from travelling.
- There is no offline mode. It needs a current Chrome, Edge or Firefox, or Safari 17 or later.

## Learn more

- [Every page explained](docs/QUICKSTART.md)
- [How it works](docs/ARCHITECTURE.md), and
  [how the lists are signed and checked](docs/WATCHLIST_FORMAT.md)
- [How often it finds the right name](docs/RECALL.md)
- [Working on the code](docs/GETTING_STARTED.md) and [hosting your own copy](docs/DEPLOY.md)
- [Reporting a security problem](SECURITY.md)
- [What changed](CHANGELOG.md)

Free under the [MIT license](LICENSE). The [notice](NOTICE) has the full disclaimer and says
where the lists come from.
