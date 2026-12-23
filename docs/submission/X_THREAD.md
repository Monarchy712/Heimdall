# The X thread

Draft, 23 Dec 2026. Eight posts, each at most 280 characters: `node docs/submission/count.mjs`. X counts every link as 23 characters.

**The public page is the one that the posts describe:** since 23 Dec 2026, 07:59 UTC it has the line "This is a demo treasury" and "Ask Zama's network anyway".

The three tags are placeholders. I did not guess any handle. Put the real ones in and run the count again: a handle can be longer than its placeholder.

Every number has its source in `CLAIMS.md`. No picture shows a decrypted amount.

## Post 1, option A

Picture: `images/demo-overview.png`

```text
confidential tokens hide your amounts. they don't tell you who can still read them.

I built Heimdall for that. paste an address on BNB Chain testnet and see who can read your encrypted amounts, and who can move your tokens.

https://monarchy712.github.io/Heimdall/
```

## Post 1, option B

Picture: `images/demo-overview.png`

```text
you let a bookkeeper read your encrypted payments. a year later, can they still?

I built Heimdall to answer that on BNB Chain testnet. it lists who can read your confidential tokens and who can move them, and helps you end what can be ended.

https://monarchy712.github.io/Heimdall/
```

## Post 2

No picture.

```text
I looked at the testnet wallets that hold confidential tokens. in 15.3% of them (240 of 1,573), an account that deserves a second look can read a transfer or a balance. that is excluding likely payers.

it's testnet, so no real money.
```

## Post 3

Picture: `images/permission.png`

```text
there is a demo treasury to click through, no wallet needed. I planted every problem in it myself.

a bot that can move its tokens and never expires. a bookkeeper who can read every new payment in one token. each comes with the transaction that allowed it.
```

## Post 4

Picture: `images/refused-by-relayer.png`

```text
ending an access is one transaction. but is it really over?

so after ending one, I skip the check in my own page and ask Zama's relayer directly for another amount. it refuses too.

what someone has already read stays known. nobody can end that.
```

## Post 5

Picture: `images/total-preview.png`

```text
an auditor often needs the total, not every payment.

so I wrote a small contract that adds the amounts while they stay encrypted. the auditor can read the sum. a single payment is refused.

before you sign, Heimdall tells you what the total could give away.
```

## Post 6

No picture.

```text
how do I know the list is right? I rebuilt it from every event of Zama's access list, then asked the chain's own functions about the same accounts, and about accounts that never had access.

I did that for 8 addresses, some of them my own demos. no answer was different.
```

## Post 7

No picture.

```text
what it can't do:

make anyone forget an amount they have read.
undo a permanent grant.
hide who paid whom, or when.

nobody outside has audited it, and it runs on testnet only. the README says all of this too.
```

## Post 8

No picture.

```text
the code is open, and the command line needs no key to scan an address.

https://github.com/Monarchy712/Heimdall

made for the BNB Privacy Hackathon, Zama track. [TAG ZAMA] [TAG BNB CHAIN] [TAG HACKQUEST]
```
