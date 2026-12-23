-- Smaller game economy (Isaac: people should earn fewer coins).
-- New column defaults for future config rows, and existing singleton
-- rows still holding the OLD defaults are moved to the new values.
-- Admin-customised values (anything different from the old default)
-- are left untouched. No balances, ledgers or user data are changed.

ALTER TABLE "GameConfig" ALTER COLUMN "basePerTap" SET DEFAULT 1;
ALTER TABLE "GameConfig" ALTER COLUMN "dailyTapLimit" SET DEFAULT 1000;
ALTER TABLE "GameConfig" ALTER COLUMN "followTaskReward" SET DEFAULT 100;
ALTER TABLE "GameConfig" ALTER COLUMN "dailyTaskReward" SET DEFAULT 20;
ALTER TABLE "GameConfig" ALTER COLUMN "referralBonus" SET DEFAULT 100;
ALTER TABLE "FestivalConfig" ALTER COLUMN "dailyRewardCoins" SET DEFAULT 10;

UPDATE "GameConfig" SET "basePerTap" = 1 WHERE "basePerTap" = 2;
UPDATE "GameConfig" SET "dailyTapLimit" = 1000 WHERE "dailyTapLimit" = 2000;
UPDATE "GameConfig" SET "followTaskReward" = 100 WHERE "followTaskReward" = 500;
UPDATE "GameConfig" SET "dailyTaskReward" = 20 WHERE "dailyTaskReward" = 100;
UPDATE "GameConfig" SET "referralBonus" = 100 WHERE "referralBonus" = 500;
UPDATE "GameConfig" SET "leagueThresholds" = '[0,500,2000,5000,12000,30000,75000]'::jsonb
  WHERE "leagueThresholds" = '[0,1000,5000,15000,40000,100000,250000]'::jsonb;
UPDATE "GameConfig" SET "dailyRewards" = '[5,10,15,20,25,35,50]'::jsonb
  WHERE "dailyRewards" = '[25,35,50,60,75,100,200]'::jsonb;
UPDATE "FestivalConfig" SET "dailyRewardCoins" = 10 WHERE "dailyRewardCoins" = 25;
