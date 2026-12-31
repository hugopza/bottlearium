-- Sweet wine, and other drinks that the app may offer later.
alter table public.bottles drop constraint bottles_category_check;
alter table public.bottles add constraint bottles_category_check check (category in (
  'red', 'white', 'rose', 'sparkling', 'sweet', 'vermouth', 'liqueur', 'cider', 'whisky', 'rum', 'gin', 'tequila', 'vodka', 'brandy', 'beer', 'other'));
