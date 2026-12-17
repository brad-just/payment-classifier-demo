-- Synthetic transaction history for trying out the classifier.
-- Load after the stack is up:
--   docker compose exec -T db psql -U payments -d payments < samples/seed_history.sql
INSERT INTO payments ("Date","Owner","Description","Card_Member","Amount","Appears_On_Your_Statement_As","Address","City_State","Zip_Code","Country","Reference","Category") VALUES
('2025-08-04','Alex','SHELL OIL','Alex Morgan',51.10,'SHELL OIL 57444','1200 Main St','Springfield IL','62701','US','HIST-0001','Transportation-Fuel'),
('2025-08-19','Alex','CHEVRON','Sam Rivera',47.30,'CHEVRON 0098123','455 Route 66','Springfield IL','62702','US','HIST-0002','Transportation-Fuel'),
('2025-08-07','Shared','WHOLE FOODS MARKET','Alex Morgan',158.22,'WHOLE FOODS #10234','300 Market Ave','Springfield IL','62701','US','HIST-0003','Merchandise & Supplies-Groceries'),
('2025-09-07','Shared','WHOLE FOODS MARKET','Sam Rivera',131.05,'WHOLE FOODS #10234','300 Market Ave','Springfield IL','62701','US','HIST-0004','Merchandise & Supplies-Groceries'),
('2025-08-04','Sam','SPOTIFY','Sam Rivera',11.99,'SPOTIFY USA','','New York NY','10001','US','HIST-0005','Entertainment-Other Entertainment'),
('2025-09-04','Sam','SPOTIFY','Sam Rivera',11.99,'SPOTIFY USA','','New York NY','10001','US','HIST-0006','Entertainment-Other Entertainment'),
('2025-09-12','Sam','BLUE BOTTLE COFFEE','Sam Rivera',5.75,'BLUE BOTTLE COFFEE 114','45 Oak St','Springfield IL','62701','US','HIST-0007','Restaurant-Bar & Café'),
('2025-08-23','Shared','HOME DEPOT','Alex Morgan',203.40,'THE HOME DEPOT #4721','900 Industrial Pkwy','Springfield IL','62703','US','HIST-0008','Merchandise & Supplies-Hardware Supplies'),
('2025-09-20','Shared','TRATTORIA ROMA','Alex Morgan',88.50,'TRATTORIA ROMA','18 Elm St','Springfield IL','62701','US','HIST-0009','Restaurant-Restaurant'),
('2025-08-30','Shared','CITY VET CLINIC','Sam Rivera',180.00,'CITY VET CLINIC','77 Birch Rd','Springfield IL','62704','US','HIST-0010','Business Services-Health Care Services'),
('2025-09-10','Alex','GITHUB','Alex Morgan',4.00,'GITHUB INC','','San Francisco CA','94107','US','HIST-0011','Business Services-Other Services'),
('2025-10-10','Alex','GITHUB','Alex Morgan',4.00,'GITHUB INC','','San Francisco CA','94107','US','HIST-0012','Business Services-Other Services'),
('2025-09-15','Shared','TARGET','Sam Rivera',74.60,'TARGET 00012345','2100 Retail Blvd','Springfield IL','62703','US','HIST-0013','Merchandise & Supplies-General Retail'),
('2025-10-02','Sam','AMAZON MARKETPLACE','Sam Rivera',34.50,'AMZN Mktp US','','Seattle WA','98109','US','HIST-0014','Merchandise & Supplies-Internet Purchase'),
('2025-09-15','Alex','NETFLIX','Alex Morgan',15.49,'NETFLIX.COM','','Los Gatos CA','95032','US','HIST-0015','Entertainment-Other Entertainment'),
('2025-10-15','Alex','NETFLIX','Alex Morgan',15.49,'NETFLIX.COM','','Los Gatos CA','95032','US','HIST-0016','Entertainment-Other Entertainment')
ON CONFLICT ("Reference") DO NOTHING;
