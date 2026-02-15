# School Match (prototype)

Campus matchmaking website for large Pensacola-area high schools with **weekly Tuesday 9pm (Central)** match drops, not continuous browsing.

## Schools (separate pools)
- Catholic High School
- Pensacola High School
- Washington High School
- Gulf Breeze High School
- Tate High School

## What’s implemented
- Login + age verification (DOB check) + sessions (cookie)
- School selection (separate matching pools)
- Research-style questionnaire (values, interests, lifestyle, relationship prefs)
- Weekly match reveal screen (locks until Tuesday 9pm)
- Compatibility score + shared traits
- “Ship” feature: friends can suggest pairs; votes boost match odds
- Basic profile + basic messaging

## Run
```sh
cd "school match"
npm run dev
```

Then open `http://localhost:3000`.

## Notes / safety
This is a **local prototype** (JSON file persistence) intended for product exploration, not production use.

