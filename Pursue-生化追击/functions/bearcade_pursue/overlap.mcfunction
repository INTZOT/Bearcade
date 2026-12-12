


tag @a[hasitem={item=bearcade:pursue_mp5,quantity=2..}] add overlap1
tellraw @a[tag=overlap1] {"rawtext":[{"text":"§7只能拥有一把已经上膛的枪械"}]}
clear @a[tag=overlap1] bearcade:pursue_mp5
give @a[tag=overlap1] bearcade:pursue_mp5emp
tag @a remove overlap1

tag @a[hasitem={item=bearcade:pursue_hk416,quantity=2..}] add overlap2
tellraw @a[tag=overlap2] {"rawtext":[{"text":"§7只能拥有一把已经上膛的枪械"}]}
clear @a[tag=overlap2] bearcade:pursue_hk416
give @a[tag=overlap2] bearcade:pursue_hk416emp
tag @a remove overlap2

tag @a[hasitem={item=bearcade:pursue_m249,quantity=2..}] add overlap3
tellraw @a[tag=overlap3] {"rawtext":[{"text":"§7只能拥有一把已经上膛的枪械"}]}
clear @a[tag=overlap3] bearcade:pursue_m249
give @a[tag=overlap3] bearcade:pursue_m249emp
tag @a remove overlap3

tag @a[hasitem={item=bearcade:pursue_m590,quantity=2..}] add overlap4
tellraw @a[tag=overlap4] {"rawtext":[{"text":"§7只能拥有一把已经上膛的枪械"}]}
clear @a[tag=overlap4] bearcade:pursue_m590
give @a[tag=overlap4] bearcade:pursue_m590emp
tag @a remove overlap4


tag @a[hasitem={item=bearcade:pursue_cxs,quantity=2..}] add overlap5
tellraw @a[tag=overlap5] {"rawtext":[{"text":"§7只能拥有一把已经上膛的枪械"}]}
clear @a[tag=overlap5] bearcade:pursue_cxs
give @a[tag=overlap5] bearcade:pursue_cxsemp
tag @a remove overlap5