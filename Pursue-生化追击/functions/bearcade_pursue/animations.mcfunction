
event entity @a[hasitem={item=bearcade:pursue_mp5,location=slot.weapon.mainhand}] bearcade:pursue_mp5
event entity @a[hasitem={item=bearcade:pursue_mp5emp,location=slot.weapon.mainhand}] bearcade:pursue_mp5
event entity @a[hasitem={item=bearcade:pursue_mp5xxx,location=slot.weapon.mainhand}] bearcade:pursue_mp5

event entity @a[hasitem={item=bearcade:pursue_hk416,location=slot.weapon.mainhand}] bearcade:pursue_hk416
event entity @a[hasitem={item=bearcade:pursue_hk416emp,location=slot.weapon.mainhand}] bearcade:pursue_hk416
event entity @a[hasitem={item=bearcade:pursue_hk416xxx,location=slot.weapon.mainhand}] bearcade:pursue_hk416

event entity @a[hasitem={item=bearcade:pursue_m249,location=slot.weapon.mainhand}] bearcade:pursue_m249
event entity @a[hasitem={item=bearcade:pursue_m249emp,location=slot.weapon.mainhand}] bearcade:pursue_m249
event entity @a[hasitem={item=bearcade:pursue_m249xxx,location=slot.weapon.mainhand}] bearcade:pursue_m249

event entity @a[hasitem={item=bearcade:pursue_m590,location=slot.weapon.mainhand}] bearcade:pursue_m590
event entity @a[hasitem={item=bearcade:pursue_m590emp,location=slot.weapon.mainhand}] bearcade:pursue_m590
event entity @a[hasitem={item=bearcade:pursue_m590xxx,location=slot.weapon.mainhand}] bearcade:pursue_m590

event entity @a[hasitem={item=bearcade:pursue_cxs,location=slot.weapon.mainhand}] bearcade:pursue_cxs
event entity @a[hasitem={item=bearcade:pursue_cxsemp,location=slot.weapon.mainhand}] bearcade:pursue_cxs
event entity @a[hasitem={item=bearcade:pursue_cxsxxx,location=slot.weapon.mainhand}] bearcade:pursue_cxs


event entity @a bearcade:pursue_b_emp
event entity @a[hasitem={item=bearcade:pursue_p,location=slot.weapon.mainhand}] bearcade:pursue_b_emp
execute as @a[hasitem={item=bearcade:pursue_mp5,quantity=1..}] at @s unless entity @s[hasitem={item=bearcade:pursue_mp5,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_mp5
execute as @a[hasitem={item=bearcade:pursue_hk416,quantity=1..}] at @s unless entity @s[hasitem={item=bearcade:pursue_hk416,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_hk416
execute as @a[hasitem={item=bearcade:pursue_m590,quantity=1..}] at @s unless entity @s[hasitem={item=bearcade:pursue_m590,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_m590

execute as @a[hasitem=[{item=bearcade:pursue_hk416,quantity=1..},{item=bearcade:pursue_mp5,quantity=1..}]] at @s unless entity @s[hasitem={item=bearcade:pursue_hk416,location=slot.weapon.mainhand}] run execute unless entity @s[hasitem={item=bearcade:pursue_mp5,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_hk416_mp5
execute as @a[hasitem=[{item=bearcade:pursue_hk416,quantity=1..},{item=bearcade:pursue_m590,quantity=1..}]] at @s unless entity @s[hasitem={item=bearcade:pursue_hk416,location=slot.weapon.mainhand}] run execute unless entity @s[hasitem={item=bearcade:pursue_m590,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_hk416_m590
execute as @a[hasitem=[{item=bearcade:pursue_m590,quantity=1..},{item=bearcade:pursue_mp5,quantity=1..}]] at @s unless entity @s[hasitem={item=bearcade:pursue_m590,location=slot.weapon.mainhand}] run execute unless entity @s[hasitem={item=bearcade:pursue_mp5,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b_m590_mp5

execute as @a[hasitem=[{item=bearcade:pursue_m590,quantity=1..},{item=bearcade:pursue_mp5,quantity=1..},{item=bearcade:pursue_hk416,quantity=1..}]] at @s unless entity @s[hasitem={item=bearcade:pursue_m590,location=slot.weapon.mainhand}] run execute unless entity @s[hasitem={item=bearcade:pursue_mp5,location=slot.weapon.mainhand}] run execute unless entity @s[hasitem={item=bearcade:pursue_hk416,location=slot.weapon.mainhand}] run event entity @s bearcade:pursue_b

event entity @a[tag=bearcade:pursue_sight] bearcade:pursue_sight
event entity @a[tag=bearcade:pursue_d] bearcade:pursue_d



hud @a[hasitem={item=bearcade:pursue_p,location=slot.weapon.mainhand}] hide crosshair
event entity @a[hasitem={item=bearcade:pursue_p,location=slot.weapon.mainhand}] bearcade:pursue_b_emp


replaceitem entity @a[scores={bearcade:pursue_cxsxxx=2..},hasitem={item=bearcade:pursue_cxsxxx,location=slot.weapon.mainhand}] slot.weapon.mainhand 0 bearcade:pursue_cxsemp
replaceitem entity @a[scores={bearcade:pursue_mp5xxx=1..},hasitem={item=bearcade:pursue_mp5xxx,location=slot.weapon.mainhand}] slot.weapon.mainhand 0 bearcade:pursue_mp5emp
replaceitem entity @a[scores={bearcade:pursue_hk416xxx=1..},hasitem={item=bearcade:pursue_hk416xxx,location=slot.weapon.mainhand}] slot.weapon.mainhand 0 bearcade:pursue_hk416emp
replaceitem entity @a[scores={bearcade:pursue_m249xxx=1..},hasitem={item=bearcade:pursue_m249xxx,location=slot.weapon.mainhand}] slot.weapon.mainhand 0 bearcade:pursue_m249emp
replaceitem entity @a[scores={bearcade:pursue_m590xxx=1..},hasitem={item=bearcade:pursue_m590xxx,location=slot.weapon.mainhand}] slot.weapon.mainhand 0 bearcade:pursue_m590emp
replaceitem entity @a[hasitem=[{item=bearcade:pursue_m590xxx,location=slot.weapon.mainhand},{item=bearcade:pursue_fast,location=slot.weapon.offhand}]] slot.weapon.mainhand 0 bearcade:pursue_m590emp
