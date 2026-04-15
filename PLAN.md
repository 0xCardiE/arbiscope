So I want to fetch coins from coingecko but we should only fetch coins that are traded on DEXes.

We want to have their price and mcap info but most important is to fetch the pairs contracts address from uniswap and similar contracts.

With that we want to check current price of token in each pair and show in a table possible discrepancies in price kind of check possibilities for arbitrages between pairs.

As we are basing this on ethereum L1 then we dont need to check state of this more then once every 12 seconds or so. But we want to do that and have check of that.

so main list would have tokens by name and prices from different pairs. also pair has to have some liquidity. Not sure how to messure this but lets say we want to have depth to change at least some X dollars without slippage. Lets say we want to swap $100 and that there is below 0.0 slippage.  This should be configurable as main paramaetar somewhwere but starting from this.

With this, we should be saving those values for each coin we track in DB. so we can historicaly check how this moves and what were the moves and possible opportunities.
List 300 items per one page on viewing this.

lets start from coins below 100 mcap list. use this list that just has investible coins
/Users/marko/Documents/Work/arby/investible-coins.md

use etherscan API key we added for info if needed and also I added many RPC endpoints probably this will be useful for fetching data and prices of a token.

This is all kind of exploratory thing to have an overview to see how prices move about and is there chances for some small arbitrages between pairs.

Also we want to fetch prices of pairs on other chains, lets say if some token has pair on arbitrum or optimism or base or any other chain, we want to compate that as well. RPCs are there for those chains also.

no login needed or anything for now, this will be used locally for now.
probably best to use next.js for frontend, viem and wagmi for libraries. so TS app this should be.

visually choose something simple and easy to read. nothing specific for now.
make up some name for it also.

